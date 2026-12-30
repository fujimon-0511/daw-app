// 保存の流れ（#64 手動保存・#65 自動保存、09 の 6章）。React に依存しない形にして、時間の進みをテストで確かめる
//
// - 変えてから autosaveDelayMs たつと自動で保存する（変えるたびに待ち直す）。saveNow はすぐ保存する
// - 送っている間は重ねて送らない。終わったときに変更が残っていれば、新しい更新番号でもう一度送る
// - 409 SONG_CONFLICT：conflict にして自動保存を止める。上書き（overwrite）か読み込み直し（reset）を待つ
// - 通信が切れた（fetch 自体の失敗・オフライン）：offline。サーバーの不調（5xx・408・429）：error。
//   どちらも retryDelayMs から倍々（上限 maxRetryDelayMs）で間をあけてやり直す。online() ですぐやり直す
// - ログインの期限切れ（更新もできない 401）：expired。D-06 でログインし直してもらう。送るのをやめる
// - やり直しても直らない失敗（400・404・プログラムの誤りなど）：failed。自動ではやり直さない
// - 送れなかった・片付けるときに残っている変更は backup でブラウザに残し、全部保存できたら消す（D-06、#118）
// - 片付けた（dispose）あとでも、離れる直前の saveNow で待たせた分は、送っている保存が終わったら 1 回だけ送る
import { ApiError, REFRESH_INVALID } from "@/lib/api/client";

export type SaveStatus = "saved" | "pending" | "saving" | "error" | "offline" | "failed" | "conflict" | "expired";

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
  /** 保存できていない変更をブラウザに残す・消す手段（D-06） */
  backup?: { write: (data: T, revision: number) => void; clear: () => void };
  /** 初めから保存できていない中身（ブラウザに残っていたもの）。渡すと「まだ保存していない」で始める */
  initialData?: T;
};

export type SaveController<T> = ReturnType<typeof createSaveController<T>>;

const SONG_CONFLICT = "SONG_CONFLICT";

/** 409 の details から今の更新番号を読む。読めなければ null */
function conflictRevisionOf(err: ApiError): number | null {
  const reason = err.details.find((d) => d.field === "revision")?.reason;
  const n = Number(reason);
  return reason !== undefined && Number.isInteger(n) && n > 0 ? n : null;
}

/** サーバーがこの中身を受け付けない（送り直しても同じ）。ぶつかり・ログイン切れ・やり直せるものは除く */
function isRejected(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    !isRetryable(err.status) &&
    err.code !== SONG_CONFLICT &&
    err.code !== REFRESH_INVALID
  );
}

/** やり直せば通るかもしれない HTTP の番号（サーバーの不調・混み合い） */
function isRetryable(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

export function createSaveController<T>(opts: SaveControllerOptions<T>) {
  const autosaveDelay = opts.autosaveDelayMs ?? 3000;
  const firstRetryDelay = opts.retryDelayMs ?? 5000;
  const maxRetryDelay = opts.maxRetryDelayMs ?? 60000;
  const isOnline = opts.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine);

  const restored = opts.initialData !== undefined;
  let state: SaveState = { status: restored ? "pending" : "saved", revision: opts.revision, conflictRevision: null };
  const listeners = new Set<() => void>();
  let data: T | undefined = opts.initialData;
  /** まだ送っていない変更があるか */
  let dirty = restored;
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

  /** 止まっている（選んでもらうまで送らない）状態か */
  const blocked = () => state.status === "conflict" || state.status === "expired";

  function writeBackup() {
    if (data !== undefined) opts.backup?.write(data, state.revision);
  }

  function flush() {
    clearTimer();
    if (disposed) return;
    send();
  }

  function send() {
    if (blocked() || !dirty || data === undefined) return;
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
    let request: Promise<{ revision: number }>;
    try {
      request = Promise.resolve(opts.save(sent, state.revision));
    } catch (err) {
      request = Promise.reject(err);
    }
    request.then(
      (res) => {
        inFlight = false;
        if (disposed) {
          // 離れたあと：離れる直前に頼まれた分だけ、新しい番号で 1 回送る（状態の知らせ・やり直しはしない）
          state = { ...state, revision: res.revision };
          if (dirty && flushAfter) send();
          else if (dirty) writeBackup(); // 残りは送らないので、新しい番号で残し直す（開き直したときに 409 にならないように）
          else opts.backup?.clear();
          return;
        }
        retryDelay = firstRetryDelay;
        set({ revision: res.revision, status: dirty ? "pending" : "saved" });
        if (!dirty) opts.backup?.clear();
        if (dirty) {
          if (flushAfter) flush();
          else schedule(autosaveDelay);
        }
      },
      (err: unknown) => {
        inFlight = false;
        dirty = true; // 送れなかったので、まだ保存していない
        // サーバーが受け付けない中身（400）・無い曲（404）は、残しても開き直すたびに同じ失敗になるので残さない
        if (isRejected(err)) opts.backup?.clear();
        else writeBackup();
        if (disposed) return;
        if (err instanceof ApiError && err.code === REFRESH_INVALID) {
          clearTimer();
          set({ status: "expired" });
          return;
        }
        if (err instanceof ApiError && err.code === SONG_CONFLICT) {
          clearTimer();
          set({ status: "conflict", conflictRevision: conflictRevisionOf(err) });
          return;
        }
        // fetch 自体の失敗（TypeError）やオフラインは「通信が切れた」
        if (err instanceof TypeError || !isOnline()) retryLater("offline");
        else if (err instanceof ApiError && isRetryable(err.status)) retryLater("error");
        else {
          clearTimer();
          set({ status: "failed" });
        }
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
      if (state.status === "expired") writeBackup(); // ログインし直すまでの変更も残す
      if (disposed || inFlight || blocked()) return;
      set({ status: "pending" });
      schedule(autosaveDelay);
    },
    /** すぐ保存する（保存ボタン・Ctrl+S・画面を離れるとき） */
    saveNow() {
      flush();
    },
    /** つながった。待たずにやり直す */
    online() {
      retryDelay = firstRetryDelay;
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
      opts.backup?.clear(); // この画面の変更は捨てたので、残したものも消す
      set({ status: "saved", revision, conflictRevision: null });
    },
    /** 保存できていない変更があるか（閉じる前の確認に使う） */
    hasUnsavedChanges(): boolean {
      return dirty || inFlight || blocked();
    },
    /** 動かし始める（React の開発時は、片付けたあとにもう一度呼ばれる） */
    start() {
      disposed = false;
      if (dirty && !blocked()) schedule(autosaveDelay);
    },
    /** 片付ける。start するまで自動保存しない */
    dispose() {
      disposed = true;
      clearTimer();
      if (dirty || inFlight) writeBackup(); // 離れたあとに保存できなくても、開き直したときに続けられるように
    },
  };
}
