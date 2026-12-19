import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { createToneForTest } from "../audio/toneForTest";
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

const undoButton = () => screen.getByRole("button", { name: "元に戻す" });
const redoButton = () => screen.getByRole("button", { name: "やり直し" });
const tempoInput = () => screen.getByRole("spinbutton", { name: "テンポ" });

function changeTempo(value: string) {
  fireEvent.change(tempoInput(), { target: { value } });
  fireEvent.keyDown(tempoInput(), { key: "Enter" });
}

describe("元に戻す・やり直しのボタンとキー（#14）", () => {
  it("最初は押せず、変えると押せる。戻すと再生中の Transport にもすぐ反映する", async () => {
    render(<EditorScreen title="t" />);
    expect(undoButton()).toBeDisabled();
    expect(redoButton()).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "▶ 再生" }));
    await screen.findByRole("button", { name: "❚❚ 一時停止" });
    changeTempo("90");
    expect(undoButton()).toBeEnabled();

    fireEvent.click(undoButton());
    expect(tempoInput()).toHaveValue(120);
    expect(fake.tone.transport.bpm.value).toBe(120);
    expect(undoButton()).toBeDisabled();
    expect(redoButton()).toBeEnabled();

    fireEvent.click(redoButton());
    expect(tempoInput()).toHaveValue(90);
    expect(fake.tone.transport.bpm.value).toBe(90);
  });

  it("Ctrl+Z・Ctrl+Y で戻す・やり直す", () => {
    render(<EditorScreen title="t" />);
    changeTempo("90");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(tempoInput()).toHaveValue(120);
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(tempoInput()).toHaveValue(90);
  });

  it("テンポの入力欄の中の Ctrl+Z は曲を戻さない（ブラウザの入力の取り消しにまかせる）", () => {
    render(<EditorScreen title="t" />);
    changeTempo("90");
    const event = fireEvent.keyDown(tempoInput(), { key: "z", ctrlKey: true });
    expect(event).toBe(true); // preventDefault していない
    expect(tempoInput()).toHaveValue(90);
    expect(undoButton()).toBeEnabled();
  });
});
