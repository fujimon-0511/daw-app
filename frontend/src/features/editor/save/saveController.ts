// 保存の流れ（#64 手動保存・#65 自動保存、09 の 6章）。React に依存しない形にして、時間の進みをテストで確かめる
//
// - 変えてから autosaveDelayMs たつと自動で保存する（変えるたびに待ち直す）。saveNow はすぐ保存する
// - 送っている間は重ねて送らない。終わったときに変更が残っていれば、新しい更新番号でもう一度送る
// - 409 SONG_CONFLICT：conflict にして自動保存を止める。上書き（overwrite）か読み込み直し（reset）を待つ
// - 通信が切れた（fetch 自体の失敗・オフライン）：offline。そのほかの失敗：error。
//   どちらも retryDelayMs から倍々（上限 maxRetryDelayMs）で間をあけてやり直す。online() ですぐやり直す
import { ApiError } from "@/lib/api/client";

export type SaveStatus = "saved" | "pending" | "saving" | "error" | "offline" | "conflict";

export type SaveState = {
  status: SaveStatus;
  /** 今の更新番号（読み込んだとき・最後に保存できたときの番号） */
  revision: number;
  /** ぶつかったときの、サーバーの今の更新番号（上書きで使う） */
  conflictRevision: number | null;
};

export type SaveFn<T> = (data: T, revision: number) => Promise<{ revision: number }>;

export type SaveControllerOptions<T> = {
  save: SaveFn<T>;
  /** 読み込んだときの更新番号 */
  revision: number;
  autosaveDelayMs?: number;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  isOnline?: () => boolean;
};

export type SaveController<T> = ReturnType<typeof createSaveController<T>>;

const SONG_CONFLICT = "SONG_CONFLICT";

/** 409 の details から今の更新番号を読む。読めなければ null */
function conflictRevisionOf(err: ApiError): number | null {
  const reason = err.details.find((d) => d.field === "revision")?.reason;
  const n = Number(reason);
  return reason !== undefined && Number.isInteger(n) && n > 0 ? n : null;
}

export function createSaveController<T>(opts: SaveControllerOptions<T>) {
  const autosaveDelay = opts.autosaveDelayMs ?? 3000;
  const firstRetryDelay = opts.retryDelayMs ?? 5000;
  const maxRetryDelay = opts.maxRetryDelayMs ?? 60000;
  const isOnline = opts.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine);

  let state: SaveState = { status: "saved", revision: opts.revision, conflictRevision: null };
  const listeners = new Set<() => void>();
  let data: T | undefined;
  /** まだ送っていない変更があるか */
  let dirty = false;
  let inFlight = false;
  /** 送っている間に saveNow が呼ばれた（終わったらすぐ送る） */
  let flushAfter = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retryDelay = firstRetryDelay;
  let disposed = false;

  function set(next: Partial<SaveState>) {
    const merged = { ...state, ...next };
    if (
      merged.status === state.status &&
      merged.revision === state.revision &&
      merged.conflictRevision === state.conflictRevision
    ) {
      return;
    }
    state = merged;
    listeners.forEach((fn) => fn());
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule(ms: number) {
    clearTimer();
    timer = setTimeout(flush, ms);
  }

  function retryLater(status: "error" | "offline") {
    set({ status });
    schedule(retryDelay);
    retryDelay = Math.min(retryDelay * 2, maxRetryDelay);
  }

  function flush() {
    clearTimer();
    if (disposed || state.status === "conflict" || !dirty || data === undefined) return;
    if (inFlight) {
      flushAfter = true;
      return;
    }
    if (!isOnline()) {
      retryLater("offline");
      return;
    }
    const sent = data;
    dirty = false;
    inFlight = true;
    flushAfter = false;
    set({ status: "saving" });
    opts.save(sent, state.revision).then(
      (res) => {
        inFlight = false;
        if (disposed) return;
        retryDelay = firstRetryDelay;
        set({ revision: res.revision, status: dirty ? "pending" : "saved" });
        if (dirty) {
          if (flushAfter) flush();
          else schedule(autosaveDelay);
        }
      },
      (err: unknown) => {
        inFlight = false;
        dirty = true; // 送れなかったので、まだ保存していない
        if (disposed) return;
        if (err instanceof ApiError && err.code === SONG_CONFLICT) {
          clearTimer();
          set({ status: "conflict", conflictRevision: conflictRevisionOf(err) });
          return;
        }
        // fetch 自体の失敗（TypeError）やオフラインは「通信が切れた」
        retryLater(!(err instanceof ApiError) || !isOnline() ? "offline" : "error");
      },
    );
  }

  return {
    getState: (): SaveState => state,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** 曲が変わった。自動保存を待ち直す */
    change(next: T) {
      data = next;
      dirty = true;
      if (disposed || inFlight || state.status === "conflict") return;
      set({ status: "pending" });
      schedule(autosaveDelay);
    },
    /** すぐ保存する（保存ボタン・Ctrl+S・画面を離れるとき） */
    saveNow() {
      flush();
    },
    /** つながった。待たずにやり直す */
    online() {
      if (state.status === "offline" || state.status === "error") flush();
    },
    /** D-05「この画面の内容で上書きする」：サーバーの今の番号で送り直す */
    overwrite() {
      if (state.status !== "conflict" || state.conflictRevision === null) return;
      dirty = true;
      set({ status: "pending", revision: state.conflictRevision, conflictRevision: null });
      flush();
    },
    /** D-05「最新の内容を読み込む」のあと：読み込んだ番号にして、保存済みに戻す */
    reset(revision: number) {
      clearTimer();
      dirty = false;
      flushAfter = false;
      retryDelay = firstRetryDelay;
      set({ status: "saved", revision, conflictRevision: null });
    },
    /** 保存できていない変更があるか（閉じる前の確認に使う） */
    hasUnsavedChanges(): boolean {
      return dirty || inFlight || state.status === "conflict";
    },
    /** 動かし始める（React の開発時は、片付けたあとにもう一度呼ばれる） */
    start() {
      disposed = false;
      if (dirty && state.status !== "conflict") schedule(autosaveDelay);
    },
    /** 片付ける。start するまで自動保存しない */
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}
