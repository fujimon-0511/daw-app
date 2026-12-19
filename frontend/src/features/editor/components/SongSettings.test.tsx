import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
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

/** 4 小節の曲。3 小節目に 1 つ、4 小節目の終わりをまたがない音符が 1 つ */
function song(): Song {
  const s = structuredClone(createInitialSong());
  s.bars = 4;
  s.tracks[0].notes = [
    { id: "n_bar30001", pitch: 72, start: 3840, duration: 480, velocity: 100 },
    { id: "n_bar10001", pitch: 72, start: 0, duration: 480, velocity: 100 },
  ];
  return s;
}

async function startPlaying() {
  fireEvent.click(screen.getByRole("button", { name: "▶ 再生" }));
  await screen.findByRole("button", { name: "❚❚ 一時停止" });
}

describe("ツールバーのテンポ・キー（#13）", () => {
  it("テンポを変えると再生中の Transport に反映する。範囲外・整数でない値は元に戻す", async () => {
    render(<EditorScreen title="t" song={song()} />);
    await startPlaying();
    const tempo = screen.getByRole("spinbutton", { name: "テンポ" });

    fireEvent.change(tempo, { target: { value: "90" } });
    fireEvent.keyDown(tempo, { key: "Enter" });
    expect(fake.tone.transport.bpm.value).toBe(90);

    for (const bad of ["241", "39", "100.5", ""]) {
      const input = screen.getByRole("spinbutton", { name: "テンポ" });
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.blur(input);
      expect(input).toHaveValue(90);
    }
    expect(fake.tone.transport.bpm.value).toBe(90);
  });

  it("キーは 01 の 4.2 の値だけ選べる", () => {
    render(<EditorScreen title="t" song={song()} />);
    const tonic = screen.getByRole("combobox", { name: "キーの主音" });
    expect(within(tonic).getAllByRole("option")).toHaveLength(12);
    fireEvent.change(tonic, { target: { value: "F#" } });
    fireEvent.change(screen.getByRole("combobox", { name: "メジャー・マイナー" }), {
      target: { value: "minor" },
    });
    expect(tonic).toHaveValue("F#");
    expect(screen.getByRole("combobox", { name: "メジャー・マイナー" })).toHaveValue("minor");
  });
});

describe("D-04 曲の設定（#13）", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: "⚙ 曲の設定" }));

  it("テンポ・キー・小節数をまとめて変え、ツールバーと再生に反映する", async () => {
    render(<EditorScreen title="t" song={song()} />);
    await startPlaying();
    open();
    const dialog = screen.getByRole("dialog", { name: "曲の設定" });
    fireEvent.change(within(dialog).getByLabelText("テンポ"), { target: { value: "150" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "キーの主音" }), {
      target: { value: "D" },
    });
    fireEvent.change(within(dialog).getByLabelText("小節数"), { target: { value: "16" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "決定" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("4/4・16小節")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "テンポ" })).toHaveValue(150);
    expect(screen.getByRole("combobox", { name: "キーの主音" })).toHaveValue("D");
    expect(fake.tone.transport.bpm.value).toBe(150);
    expect(fake.tone.transport.loopEnd).toBe(`${16 * 1920}i`);
  });

  it("テンポが範囲外なら決定できない。やめる・Esc では何も変えない", () => {
    render(<EditorScreen title="t" song={song()} />);
    open();
    const dialog = screen.getByRole("dialog", { name: "曲の設定" });
    fireEvent.change(within(dialog).getByLabelText("テンポ"), { target: { value: "300" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("40〜240");
    expect(within(dialog).getByRole("button", { name: "決定" })).toBeDisabled();
    expect(within(dialog).getAllByRole("option").filter((o) => o.closest("#song-settings-bars")))
      .toHaveLength(32);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "テンポ" })).toHaveValue(120);
  });

  it("減らしてはみ出す音符があれば確かめる。やめるなら何も変えず、OK なら消して減らす", () => {
    render(<EditorScreen title="t" song={song()} />);
    open();
    fireEvent.change(screen.getByLabelText("小節数"), { target: { value: "2" } });
    expect(screen.getByText("※ 減らすと、はみ出た音符は消えます")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "決定" }));

    const confirm = screen.getByRole("dialog", { name: "小節数を減らします" });
    expect(confirm).toHaveTextContent("1個の音符が消えます。");
    expect(confirm).toHaveTextContent("よろしいですか？");
    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));
    // D-04 に戻り、曲は変わっていない
    expect(screen.getByRole("dialog", { name: "曲の設定" })).toBeInTheDocument();
    expect(screen.getByText("4/4・4小節")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("4/4・2小節")).toBeInTheDocument();
  });

  it("はみ出す音符が無ければ確かめずに減らす", () => {
    render(<EditorScreen title="t" song={song()} />);
    open();
    fireEvent.change(screen.getByLabelText("小節数"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("4/4・3小節")).toBeInTheDocument();
  });

  it("再生中（ループしない）に減らして位置が終わりより後ろになったら止まる", async () => {
    render(<EditorScreen title="t" song={song()} />);
    await startPlaying();
    fake.tone.transport.ticks = 3000;
    open();
    fireEvent.change(screen.getByLabelText("小節数"), { target: { value: "1" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "決定" })));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(fake.tone.transport.state).toBe("stopped");
    expect(screen.getByRole("button", { name: "▶ 再生" })).toBeInTheDocument();
  });
});

describe("ダイアログのフォーカス（#34）", () => {
  const settingsButton = () => screen.getByRole("button", { name: "⚙ 曲の設定" });
  /** 利用者がボタンを押したときのように、フォーカスを移してから押す */
  const openFromButton = () => {
    settingsButton().focus();
    fireEvent.click(settingsButton());
  };
  const toConfirm = () => {
    fireEvent.change(screen.getByLabelText("小節数"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    return screen.getByRole("dialog", { name: "小節数を減らします" });
  };

  it("曲の設定 → 確認 → やめる と切りかわっても、フォーカスはダイアログの中にある", () => {
    render(<EditorScreen title="t" song={song()} />);
    openFromButton();
    const confirm = toConfirm();
    expect(confirm).toContainElement(document.activeElement as HTMLElement);

    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));
    expect(screen.getByRole("dialog", { name: "曲の設定" })).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("Tab・Shift+Tab でダイアログの外に出ない（最後の次は最初、最初の前は最後）", () => {
    render(<EditorScreen title="t" song={song()} />);
    openFromButton();
    const dialog = screen.getByRole("dialog", { name: "曲の設定" });
    const close = within(dialog).getByRole("button", { name: "閉じる" });
    const decide = within(dialog).getByRole("button", { name: "決定" });

    decide.focus();
    fireEvent.keyDown(decide, { key: "Tab" });
    expect(close).toHaveFocus();

    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(decide).toHaveFocus();

    // 何かの拍子にフォーカスが外に出ていても、Tab で中に戻す
    settingsButton().focus();
    fireEvent.keyDown(settingsButton(), { key: "Tab" });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("テンポが範囲外で「決定」が押せないときは、飛ばして最初に戻る", () => {
    render(<EditorScreen title="t" song={song()} />);
    openFromButton();
    const dialog = screen.getByRole("dialog", { name: "曲の設定" });
    fireEvent.change(within(dialog).getByLabelText("テンポ"), { target: { value: "300" } });
    const cancel = within(dialog).getByRole("button", { name: "やめる" });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Tab" });
    expect(within(dialog).getByRole("button", { name: "閉じる" })).toHaveFocus();
  });

  it("Esc・やめる・決定・確認の OK で閉じたら、⚙ 曲の設定 にフォーカスを戻す", () => {
    render(<EditorScreen title="t" song={song()} />);
    openFromButton();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(settingsButton()).toHaveFocus();

    openFromButton();
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    expect(settingsButton()).toHaveFocus();

    openFromButton();
    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    expect(settingsButton()).toHaveFocus();

    openFromButton();
    fireEvent.click(within(toConfirm()).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(settingsButton()).toHaveFocus();
  });
});
