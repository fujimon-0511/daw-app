import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { midiToFrequency } from "../audio/schedule";
import type { createToneForTest } from "../audio/toneForTest";
import { KEYBOARD_WIDTH, ROW_HEIGHT, rowsOf, RULER_HEIGHT } from "../lib/pianoRollLayout";
import { EditorScreen } from "./EditorScreen";

// 本物の Tone はブラウザの音声を使うので、偽物に差しかえる（中身は audio/toneForTest.ts）
const fake = vi.hoisted(() => ({ tone: null as unknown as ReturnType<typeof createToneForTest> }));
vi.mock("tone", async () => {
  const { createToneForTest } = await import("../audio/toneForTest");
  fake.tone = createToneForTest();
  return fake.tone.tone;
});

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 試聴で鳴らした音（偽の Tone の音色に記録されたもの） */
const played = () => fake.tone.nodes.flatMap((n) => n.played);

const y = RULER_HEIGHT + ROW_HEIGHT * 3 + 5;

/** 編集画面を開き、Tone の先読みが終わるまで待つ */
async function openEditor() {
  render(<EditorScreen title="t" />);
  await act(async () => {
    await import("tone");
    await new Promise((r) => setTimeout(r, 0));
  });
  fake.tone.nodes.forEach((n) => (n.played.length = 0));
  const scroller = screen.getByTestId("piano-roll-scroll");
  Object.defineProperty(scroller, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true });
  const pitch = rowsOf("melody")[Math.floor((y - RULER_HEIGHT + scroller.scrollTop) / ROW_HEIGHT)].pitch;
  return { scroller, pitch };
}

describe("置いた音・押した鍵盤を短く鳴らす（#32）", () => {
  it("「書く」で音符を置くと、その高さを鳴らす。消すときは鳴らさない", async () => {
    const { scroller, pitch } = await openEditor();
    fireEvent.mouseDown(scroller, { clientX: KEYBOARD_WIDTH + 10, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    expect(played().map((p) => p.note)).toEqual([midiToFrequency(pitch)]);

    fireEvent.contextMenu(scroller, { clientX: KEYBOARD_WIDTH + 10, clientY: y });
    expect(played()).toHaveLength(1);
  });

  it("左の鍵盤を押すと鳴らす（音符は置かない）", async () => {
    const { scroller, pitch } = await openEditor();
    fireEvent.mouseDown(scroller, { clientX: 5, clientY: y, button: 0 });
    expect(played().map((p) => p.note)).toEqual([midiToFrequency(pitch)]);
    expect(screen.getByRole("button", { name: "元に戻す" })).toBeDisabled();
  });

  it("M（消音）のパートでは鳴らさない", async () => {
    const { scroller } = await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "メロディを消音" }));
    fireEvent.mouseDown(scroller, { clientX: KEYBOARD_WIDTH + 10, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(scroller, { clientX: 5, clientY: y, button: 0 });
    expect(played()).toEqual([]);
  });

  it("音符を上下にドラッグすると高さが変わるたびに鳴らすが、続けて速く動かしたときは鳴らしすぎない", async () => {
    const { scroller } = await openEditor();
    const x = KEYBOARD_WIDTH + 2; // 音符の左側（右端は長さを変えるつかみ所）
    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    fake.tone.nodes.forEach((n) => (n.played.length = 0));

    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseMove(window, { clientX: x + 3, clientY: y }); // 横だけ：鳴らさない
    fireEvent.mouseMove(window, { clientX: x, clientY: y - ROW_HEIGHT }); // 1 つ上：鳴らす
    now += 10;
    fireEvent.mouseMove(window, { clientX: x, clientY: y - ROW_HEIGHT * 2 }); // すぐ次：鳴らさない
    now += 200;
    fireEvent.mouseMove(window, { clientX: x, clientY: y - ROW_HEIGHT * 3 }); // 間をあけた：鳴らす
    fireEvent.mouseUp(window);
    clock.mockRestore();
    expect(fake.tone.nodes.flatMap((n) => n.played)).toHaveLength(2);
  });

  it("速く動かして最後の高さを鳴らしそびれたときは、離したときに鳴らす（#34）", async () => {
    const { scroller } = await openEditor();
    const x = KEYBOARD_WIDTH + 2;
    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    fake.tone.nodes.forEach((n) => (n.played.length = 0));

    const clock = vi.spyOn(performance, "now").mockImplementation(() => 1000);
    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseMove(window, { clientX: x, clientY: y - ROW_HEIGHT }); // 鳴らす
    fireEvent.mouseMove(window, { clientX: x, clientY: y - ROW_HEIGHT * 2 }); // すぐ次：鳴らさない
    expect(played()).toHaveLength(1);
    fireEvent.mouseUp(window);
    clock.mockRestore();

    // 1 つ上・2 つ上の行の高さ
    const row = Math.floor((y - RULER_HEIGHT + scroller.scrollTop) / ROW_HEIGHT);
    const rows = rowsOf("melody");
    expect(played().map((p) => p.note)).toEqual([
      midiToFrequency(rows[row - 1].pitch),
      midiToFrequency(rows[row - 2].pitch),
    ]);
  });

  it("高さを変えずに離したときは鳴らさない（#34）", async () => {
    const { scroller } = await openEditor();
    const x = KEYBOARD_WIDTH + 2;
    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    fake.tone.nodes.forEach((n) => (n.played.length = 0));

    fireEvent.mouseDown(scroller, { clientX: x, clientY: y, button: 0 });
    fireEvent.mouseMove(window, { clientX: x + 30, clientY: y }); // 横だけ
    fireEvent.mouseUp(window);
    expect(played()).toEqual([]);
  });

  it("元に戻す・やり直しでは鳴らさない", async () => {
    const { scroller } = await openEditor();
    fireEvent.mouseDown(scroller, { clientX: KEYBOARD_WIDTH + 10, clientY: y, button: 0 });
    fireEvent.mouseUp(window);
    expect(played()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    fireEvent.click(screen.getByRole("button", { name: "やり直し" }));
    expect(played()).toHaveLength(1);
  });
});
