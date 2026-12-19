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
