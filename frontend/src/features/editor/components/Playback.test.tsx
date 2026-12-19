import { act, fireEvent, render, screen } from "@testing-library/react";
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
  // 編集できる幅（1024px 以上）にする
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("再生・停止・ループ（#12）", () => {
  it("再生を押すと Tone を始めて鳴らし、一時停止・停止に切りかわる。再生位置の線を出す", async () => {
    render(<EditorScreen title="はじめての曲" />);
    expect(screen.queryByTestId("playhead")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "▶ 再生" }));
    // Tone は押したときに読み込むので、切りかわるまで待つ
    expect(await screen.findByRole("button", { name: "❚❚ 一時停止" })).toBeInTheDocument();
    expect(fake.tone.transport.state).toBe("started");
    expect(screen.getByTestId("playhead")).toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "❚❚ 一時停止" })));
    expect(fake.tone.transport.state).toBe("paused");
    expect(screen.getByTestId("playhead")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "■ 停止" }));
    expect(fake.tone.transport.state).toBe("stopped");
    expect(screen.getByRole("button", { name: "▶ 再生" })).toBeInTheDocument();
    expect(screen.queryByTestId("playhead")).not.toBeInTheDocument();
  });

  it("Tone は画面を開いたときに読み込み、再生を押したらその場で（await の前に）Tone.start を呼ぶ", async () => {
    render(<EditorScreen title="はじめての曲" />);
    // 先読みが終わるまで待つ
    await act(async () => {
      await import("tone");
      await new Promise((r) => setTimeout(r, 0));
    });
    const before = fake.tone.tone.startCalls;
    fireEvent.click(screen.getByRole("button", { name: "▶ 再生" }));
    expect(fake.tone.tone.startCalls).toBe(before + 1);
    await screen.findByRole("button", { name: "❚❚ 一時停止" });
  });

  it("鳴り始める前にもう一度押しても、2 回目は無視する", async () => {
    await import("tone");
    const play = vi.spyOn(fake.tone.transport, "start");
    render(<EditorScreen title="はじめての曲" />);
    const button = screen.getByRole("button", { name: "▶ 再生" });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByRole("button", { name: "❚❚ 一時停止" });
    await act(async () => {});
    expect(play).toHaveBeenCalledOnce();
    expect(fake.tone.transport.state).toBe("started");
    play.mockRestore();
  });

  it("ループを押すと切りかわり、再生中の Transport にも反映する", async () => {
    render(<EditorScreen title="はじめての曲" />);
    const loop = screen.getByRole("button", { name: "⟲ ループ" });
    expect(loop).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "▶ 再生" }));
    await screen.findByRole("button", { name: "❚❚ 一時停止" });
    expect(fake.tone.transport.loop).toBe(false);
    fireEvent.click(loop);
    expect(loop).toHaveAttribute("aria-pressed", "true");
    expect(fake.tone.transport.loop).toBe(true);
  });
});
