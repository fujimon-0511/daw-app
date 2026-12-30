// 保存の流れ（手動保存・自動保存・ぶつかり・通信切れ）のテスト（#64・#65、09 の 6章）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { createSaveController, type SaveControllerOptions } from "./saveController";

type Call = { data: string; revision: number };

/** 送った中身を覚え、返事は resolve / reject で後から決められる偽の保存 */
function fakeSave() {
  const calls: Call[] = [];
  const pending: { resolve: (rev: number) => void; reject: (e: unknown) => void }[] = [];
  const save = vi.fn((data: string, revision: number) => {
    calls.push({ data, revision });
    return new Promise<{ revision: number }>((resolve, reject) => {
      pending.push({ resolve: (rev) => resolve({ revision: rev }), reject });
    });
  });
  return { save, calls, pending };
}

const conflict = (current: number) =>
  new ApiError(409, "SONG_CONFLICT", "req", [{ field: "revision", reason: String(current) }]);

let online = true;
function make(save: SaveControllerOptions<string>["save"], extra: Partial<SaveControllerOptions<string>> = {}) {
  return createSaveController<string>({
    save,
    revision: 1,
    autosaveDelayMs: 3000,
    retryDelayMs: 5000,
    maxRetryDelayMs: 60000,
    isOnline: () => online,
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createSaveController", () => {
  it("はじめは保存済み。変えると「まだ保存していない」になり、3 秒たつと自動で保存する", async () => {
    const f = fakeSave();
    const c = make(f.save);
    expect(c.getState().status).toBe("saved");
    expect(c.hasUnsavedChanges()).toBe(false);

    c.change("a");
    expect(c.getState().status).toBe("pending");
    expect(c.hasUnsavedChanges()).toBe(true);
    await vi.advanceTimersByTimeAsync(2999);
    expect(f.save).not.toHaveBeenCalled();

    c.change("ab"); // 変えるたびに待ち直す
    await vi.advanceTimersByTimeAsync(2999);
    expect(f.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls).toEqual([{ data: "ab", revision: 1 }]);
    expect(c.getState().status).toBe("saving");

    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState()).toMatchObject({ status: "saved", revision: 2 });
    expect(c.hasUnsavedChanges()).toBe(false);
  });

  it("saveNow はすぐ保存する。変更が無ければ何もしない", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.saveNow();
    expect(f.save).not.toHaveBeenCalled();

    c.change("a");
    c.saveNow();
    expect(f.calls).toEqual([{ data: "a", revision: 1 }]);
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.save).toHaveBeenCalledTimes(1); // 自動保存の待ちは消えている
  });

  it("保存中に変えたら、終わったあとに新しい更新番号でもう一度保存する", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    c.change("ab");
    c.saveNow(); // 送っている間は重ねて送らない
    expect(f.save).toHaveBeenCalledTimes(1);

    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.calls[1]).toEqual({ data: "ab", revision: 2 });
    f.pending[1].resolve(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState()).toMatchObject({ status: "saved", revision: 3 });
  });

  it("409 SONG_CONFLICT なら conflict になり、自動では保存しない。上書きを選ぶと今の番号で送り直す", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    f.pending[0].reject(conflict(7));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState()).toMatchObject({ status: "conflict", conflictRevision: 7 });
    expect(c.hasUnsavedChanges()).toBe(true);

    c.change("ab");
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(1);

    c.overwrite();
    expect(f.calls[1]).toEqual({ data: "ab", revision: 7 });
    f.pending[1].resolve(8);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState()).toMatchObject({ status: "saved", revision: 8, conflictRevision: null });
  });

  it("reset で読み込み直した番号にし、保存済みに戻す（最新を読み込んだとき）", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    f.pending[0].reject(conflict(7));
    await vi.advanceTimersByTimeAsync(0);

    c.change("latest"); // 読み込んだ曲を画面に入れると変更として届く
    c.reset(7);
    expect(c.getState()).toMatchObject({ status: "saved", revision: 7, conflictRevision: null });
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(1);
  });

  it("サーバーのエラーなら error にし、5 秒・10 秒…と間をあけて自動でやり直す", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    f.pending[0].reject(new ApiError(500, "INTERNAL_ERROR"));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("error");

    await vi.advanceTimersByTimeAsync(5000);
    expect(f.save).toHaveBeenCalledTimes(2);
    f.pending[1].reject(new ApiError(500, "INTERNAL_ERROR"));
    await vi.advanceTimersByTimeAsync(9999);
    expect(f.save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.save).toHaveBeenCalledTimes(3);
    f.pending[2].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState()).toMatchObject({ status: "saved", revision: 2 });
  });

  it("通信が切れていたら offline にし、つながったら（online）保存する", async () => {
    const f = fakeSave();
    const c = make(f.save);
    online = false;
    c.change("a");
    c.saveNow();
    expect(f.save).not.toHaveBeenCalled();
    expect(c.getState().status).toBe("offline");

    online = true;
    c.online();
    expect(f.calls).toEqual([{ data: "a", revision: 1 }]);
  });

  it("送ったときに fetch 自体が失敗したら offline にして、あとでやり直す", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    f.pending[0].reject(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("offline");
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.save).toHaveBeenCalledTimes(2);
  });

  it("subscribe で状態の変化を知らせる。dispose のあとは何もしない", async () => {
    const f = fakeSave();
    const c = make(f.save);
    const seen: string[] = [];
    const off = c.subscribe(() => seen.push(c.getState().status));
    c.change("a");
    c.saveNow();
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(["pending", "saving", "saved"]);
    off();

    c.change("b");
    c.dispose();
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(1);
  });

  it("保存中に変えてから画面を離れても（saveNow → dispose）、終わったあとに残りを 1 回だけ送る", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    c.change("ab");
    c.saveNow();
    c.dispose();
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.calls[1]).toEqual({ data: "ab", revision: 2 });
    f.pending[1].resolve(3);
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(2);
  });

  it("やり直しても直らない失敗（400・404・ログイン切れなど）は failed にして、自動ではやり直さない", async () => {
    const f = fakeSave();
    const c = make(f.save);
    c.change("a");
    c.saveNow();
    f.pending[0].reject(new ApiError(404, "SONG_NOT_FOUND"));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("failed");
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(c.hasUnsavedChanges()).toBe(true);

    c.saveNow(); // 保存ボタンでは送り直せる
    expect(f.save).toHaveBeenCalledTimes(2);
  });

  it("429 はやり直す。保存の関数が投げても固まらない", async () => {
    const c429 = make(() => Promise.reject(new ApiError(429, "RATE_LIMITED")));
    c429.change("a");
    c429.saveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(c429.getState().status).toBe("error");

    const c = make(() => {
      throw new Error("こわれた");
    });
    c.change("a");
    c.saveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("failed");
  });
});

describe("ログインの期限切れと、ブラウザへの退避（D-06、#118）", () => {
  const expired = () => new ApiError(401, "REFRESH_INVALID");

  function withBackup(extra: Partial<SaveControllerOptions<string>> = {}) {
    const f = fakeSave();
    const backup = { write: vi.fn(), clear: vi.fn() };
    const c = make(f.save, { backup, ...extra });
    return { f, c, backup };
  }

  it("更新もできない 401 は expired。自動ではやり直さず、保存ボタンでも送らない", async () => {
    const { f, c } = withBackup();
    c.change("a");
    c.saveNow();
    f.pending[0].reject(expired());
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("expired");
    expect(c.hasUnsavedChanges()).toBe(true);

    await vi.advanceTimersByTimeAsync(60000);
    c.saveNow();
    c.change("ab");
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(c.getState().status).toBe("expired");
  });

  it("保存に失敗したら、送れなかった中身と番号をブラウザに残す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    f.pending[0].reject(expired());
    await vi.advanceTimersByTimeAsync(0);
    expect(backup.write).toHaveBeenLastCalledWith("a", 1);

    const o = withBackup();
    o.c.change("b");
    o.c.saveNow();
    o.f.pending[0].reject(new ApiError(500, "INTERNAL_ERROR"));
    await vi.advanceTimersByTimeAsync(0);
    expect(o.backup.write).toHaveBeenLastCalledWith("b", 1);
  });

  it("全部保存できたら、ブラウザに残したものを消す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(backup.clear).toHaveBeenCalledTimes(1);
  });

  it("保存できていない変更を残したまま片付けたら、ブラウザに残す。離れたあとの失敗も残す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    c.change("ab");
    c.saveNow(); // 送っている途中なので、終わったら送る
    c.dispose();
    expect(backup.write).toHaveBeenLastCalledWith("ab", 1);

    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.calls[1]).toEqual({ data: "ab", revision: 2 });
    f.pending[1].reject(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(0);
    expect(backup.write).toHaveBeenLastCalledWith("ab", 2);
  });

  it("離れたあとに残りが保存できたら、ブラウザに残したものを消す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    c.dispose();
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(backup.clear).toHaveBeenCalled();
  });

  it("初めから保存できていない中身（ブラウザに残っていたもの）を渡すと、まだ保存していない状態で始め、自動で保存する", async () => {
    const { f, c } = withBackup({ initialData: "restored" });
    expect(c.getState().status).toBe("pending");
    expect(c.hasUnsavedChanges()).toBe(true);
    c.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(f.calls[0]).toEqual({ data: "restored", revision: 1 });
  });

  it("D-05「最新の内容を読み込む」で変更を捨てたら、残したものも消す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    f.pending[0].reject(conflict(5));
    await vi.advanceTimersByTimeAsync(0);
    c.reset(5);
    expect(backup.clear).toHaveBeenCalled();
  });

  it("離れたあとに保存できても残りがあれば、新しい番号で残し直す", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    c.change("ab"); // 送らずに離れる（saveNow しない）
    c.dispose();
    f.pending[0].resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(backup.write).toHaveBeenLastCalledWith("ab", 2);
    expect(backup.clear).not.toHaveBeenCalled();
  });

  it("サーバーが受け付けない中身（400）は残さない（開き直すたびに同じ失敗になるため）", async () => {
    const { f, c, backup } = withBackup();
    c.change("a");
    c.saveNow();
    f.pending[0].reject(new ApiError(400, "VALIDATION_ERROR"));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getState().status).toBe("failed");
    expect(backup.write).not.toHaveBeenCalled();
    expect(backup.clear).toHaveBeenCalled();
  });
});
