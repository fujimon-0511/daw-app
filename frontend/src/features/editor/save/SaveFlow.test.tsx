// 編集画面の保存（保存の状態・保存ボタン・Ctrl+S・D-05・閉じる前の確認）のテスト（#64・#65）
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { createInitialSong, type Song } from "@/lib/song";
import { EditorScreen } from "../components/EditorScreen";
import { ToastProvider } from "@/components/Toast";
import type { SongPersistence } from "./SaveProvider";

// 本物の Tone はブラウザの音声を使うので、偽物に差しかえる（中身は audio/toneForTest.ts）
vi.mock("tone", async () => {
  const { createToneForTest } = await import("../audio/toneForTest");
  return createToneForTest().tone;
});

beforeEach(() => {
  // 1280px の画面（編集できる幅）
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const conflict = (current: number) =>
  new ApiError(409, "SONG_CONFLICT", "req", [{ field: "revision", reason: String(current) }]);

function setup(overrides: Partial<SongPersistence> = {}) {
  const persistence: SongPersistence = {
    revision: 1,
    save: vi.fn().mockResolvedValue({ revision: 2 }),
    loadLatest: vi.fn(),
    ...overrides,
  };
  render(
    <ToastProvider>
      <EditorScreen title="夏の歌" song={createInitialSong()} persistence={persistence} />
    </ToastProvider>,
  );
  return persistence;
}

const status = () => screen.getByRole("status", { name: "保存の状態" });
const saveArg = (p: SongPersistence, i = 0) => vi.mocked(p.save).mock.calls[i] as [Song, number];

describe("編集画面の保存", () => {
  it("はじめは「✓ 保存済み」。変えると「● 保存中…」、Ctrl+S で保存して「✓ 保存済み」に戻る", async () => {
    const p = setup();
    expect(status()).toHaveTextContent("✓ 保存済み");

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    expect(status()).toHaveTextContent("● 保存中…");

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(status()).toHaveTextContent("✓ 保存済み"));
    expect(p.save).toHaveBeenCalledTimes(1);
    const [data, revision] = saveArg(p);
    expect(revision).toBe(1);
    expect(data.tracks.find((t) => t.part === "bass")?.muted).toBe(true);
  });

  it("保存ボタンでも保存できる。保存済みのときは押せない", async () => {
    const p = setup();
    const button = screen.getByRole("button", { name: "保存" });
    expect(button).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.click(button);
    await waitFor(() => expect(status()).toHaveTextContent("✓ 保存済み"));
    expect(p.save).toHaveBeenCalledTimes(1);
  });

  it("ほかの画面で先に保存されていたら D-05 を出し、「この画面の内容で上書きする」で今の番号で送り直す", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(conflict(5))
      .mockResolvedValueOnce({ revision: 6 });
    const p = setup({ save });

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "別の画面で更新されています" });
    // 選ぶまで閉じない
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "この画面の内容で上書きする" }));
    await waitFor(() => expect(status()).toHaveTextContent("✓ 保存済み"));
    expect(saveArg(p, 1)[1]).toBe(5);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("「最新の内容を読み込む」なら読み込み直して画面に出し、保存済みにする", async () => {
    const latest = { ...createInitialSong(), tempo: 90 };
    const p = setup({
      save: vi.fn().mockRejectedValue(conflict(5)),
      loadLatest: vi.fn().mockResolvedValue({ song: latest, revision: 5 }),
    });

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await screen.findByRole("dialog", { name: "別の画面で更新されています" });

    fireEvent.click(screen.getByRole("button", { name: "最新の内容を読み込む" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(p.loadLatest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("spinbutton", { name: "テンポ" })).toHaveValue(90);
    expect(status()).toHaveTextContent("✓ 保存済み");
    expect(p.save).toHaveBeenCalledTimes(1);
  });

  it("保存できていない変更があるときに閉じようとすると、ブラウザの確認を出す", () => {
    setup();
    const quiet = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    const ask = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ask);
    expect(ask.defaultPrevented).toBe(true);
  });

  it("保存に失敗したら「⚠ 保存できていません」、通信が切れたら「⚠ オフライン」と出す", async () => {
    const save = vi
      .fn()
      .mockResolvedValue({ revision: 2 })
      .mockRejectedValueOnce(new ApiError(500, "INTERNAL_ERROR"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    setup({ save });

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(status()).toHaveTextContent("⚠ 保存できていません（自動でやり直します）"));

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(status()).toHaveTextContent("⚠ オフライン（つながったら保存します）"));
  });

  it("保存の用意が無いとき（お試し）は「保存しません（お試し版）」のまま", () => {
    render(<EditorScreen title="お試し" />);
    expect(screen.getByText("保存しません（お試し版）")).toBeInTheDocument();
    act(() => {
      fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    });
  });
});

describe("ログインの期限切れ（D-06）と保存のトースト（#118）", () => {
  it("更新もできない 401 なら D-06 を出す。選ぶまで閉じず、「ログインする」でログインし直しへ", async () => {
    const relogin = vi.fn();
    setup({ save: vi.fn().mockRejectedValue(new ApiError(401, "REFRESH_INVALID")), relogin });

    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "ログインの期限が切れました" });
    expect(dialog).toHaveTextContent("編集中の内容はこのブラウザに残っています。もう一度ログインすると保存を続けます。");
    expect(status()).toHaveTextContent("⚠ ログインの期限が切れました");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "ログインする" }));
    expect(relogin).toHaveBeenCalledTimes(1);
  });

  it("保存ボタン・Ctrl+S で保存できたら「保存しました」と知らせる（自動保存では知らせない）", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(await screen.findByText("保存しました")).toBeInTheDocument();
  });

  it("保存に失敗してやり直すときは「保存できませんでした。もう一度試します」と知らせる", async () => {
    setup({ save: vi.fn().mockRejectedValueOnce(new ApiError(500, "INTERNAL_ERROR")).mockResolvedValue({ revision: 2 }) });
    fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("保存できませんでした。もう一度試します");
  });

  it("やり直しが続けて失敗しても、知らせは 1 つだけ", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const save = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(500, "INTERNAL_ERROR"))
        .mockRejectedValueOnce(new ApiError(500, "INTERNAL_ERROR"))
        .mockResolvedValue({ revision: 2 });
      setup({ save });
      fireEvent.click(screen.getByRole("button", { name: "ベースを消音" }));
      fireEvent.keyDown(window, { key: "s", ctrlKey: true });
      await screen.findByRole("alert");
      await act(() => vi.advanceTimersByTimeAsync(5000)); // 1 回目のやり直し（また失敗）
      expect(save).toHaveBeenCalledTimes(2);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
