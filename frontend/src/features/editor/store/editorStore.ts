// 編集画面の状態（09 の 2章）。曲データ・選んでいるパート・道具を Zustand で持つ
import { createStore } from "zustand/vanilla";
import {
  collectNoteIds,
  createInitialSong,
  createNoteId,
  DEFAULT_VELOCITY,
  isValidBars,
  isValidKey,
  isValidTempo,
  resizeSong,
  type Part,
  type Song,
  type SongKey,
  type Track,
} from "@/lib/song";
import {
  addNote,
  deleteNote,
  moveNote,
  resizeNote,
  type EditError,
  type EditResult,
} from "../lib/noteEdit";
import { emptyHistory, record, redo, undo, type History } from "../lib/history";
import type { PlaybackState } from "../audio/player";

/** 道具：書く・選ぶ・消す（06 の編集画面のツールバー） */
export type EditorTool = "draw" | "select" | "erase";

/** 操作の結果。成功なら足した音符などの id、失敗なら理由 */
export type ActionResult = { ok: true; id: string } | { ok: false; error: EditError };

export type EditorState = {
  song: Song;
  selectedPart: Part;
  tool: EditorTool;
  /** S（そのパートだけ鳴らす）を押しているパート。曲データには保存しない（06 の 11章、09 の 2章） */
  soloPart: Part | null;
  /** 他のパートの音符を薄く重ねて見せるか（06 の 5.1 の ③ のチェック） */
  showOtherParts: boolean;
  /** 再生の状態（10 の 2章）。曲データには保存しない */
  playback: PlaybackState;
  /** ループするか（曲の頭から終わりまでをくり返す） */
  loop: boolean;
  /** 元に戻す・やり直しの履歴（#14、09 の 4章）。曲データには保存しない */
  history: History;

  /** 読み込んだ曲（または初期データ）に入れ替える。履歴は空にする */
  loadSong: (song: Song) => void;
  selectPart: (part: Part) => void;
  setTool: (tool: EditorTool) => void;
  /** M（消音）を切りかえる */
  setMuted: (part: Part, muted: boolean) => void;
  /** 音量（0.0〜1.0。外の値は端に寄せ、小数 2 桁にする） */
  setVolume: (part: Part, volume: number) => void;
  /** S を押す。同じパートでもう一度押すと解除する */
  toggleSolo: (part: Part) => void;
  setShowOtherParts: (show: boolean) => void;
  /** 再生の状態を変える。音を出すのは audio/PlayerProvider で、ここは表示のための値だけ */
  setPlayback: (playback: PlaybackState) => void;
  setLoop: (loop: boolean) => void;
  /**
   * テンポ・キー・小節数を変える（#13）。まとめて 1 回で変える（元に戻すも 1 回分）。
   * 範囲外（01 の 5章）が 1 つでもあれば何も変えず false。小節数を減らすと、はみ出す音符を消す・切る（08 の 4章）
   */
  updateSettings: (change: { tempo?: number; key?: SongKey; bars?: number }) => boolean;

  /** 選んでいるパートに音符を足す。velocity を省くと 100 */
  addNote: (note: {
    pitch: number;
    start: number;
    duration: number;
    velocity?: number;
  }) => ActionResult;
  moveNote: (id: string, to: { start: number; pitch: number }) => ActionResult;
  resizeNote: (id: string, duration: number) => ActionResult;
  deleteNote: (id: string) => ActionResult;
  /** 1 つ前の曲データに戻す。戻すものが無ければ false */
  undo: () => boolean;
  /** 戻したものをやり直す。やり直すものが無ければ false */
  redo: () => boolean;
};

export type EditorStoreOptions = {
  /** 最初の曲データ。省くと初期データ（01 の 4.8） */
  song?: Song;
  /** 音符 ID の乱数。テストで差し替える */
  random?: () => number;
};

function updateTrack(song: Song, part: Part, change: Partial<Track>): Song {
  const tracks = song.tracks.map((t) => (t.part === part ? { ...t, ...change } : t));
  return { ...song, tracks: tracks as Song["tracks"] };
}

/**
 * 戻した・やり直した曲に、今の M・音量を引き継ぐ（M・音量は元に戻すの対象外。09 の 4章）
 */
function keepMixer(restored: Song, current: Song): Song {
  const changed = restored.tracks.some((t, i) => {
    const now = current.tracks[i];
    return t.muted !== now.muted || t.volume !== now.volume;
  });
  if (!changed) return restored;
  const tracks = restored.tracks.map((t, i) => ({
    ...t,
    muted: current.tracks[i].muted,
    volume: current.tracks[i].volume,
  }));
  return { ...restored, tracks: tracks as Song["tracks"] };
}

/**
 * そのパートを鳴らすか（再生で使う。10 の 2章）。M（消音）のパートは鳴らさない（01 の 4.3。S より優先）。
 * M でなければ、S を押しているときはそのパートだけ、押していないときはすべて鳴らす
 */
export function isAudible(track: Track, soloPart: Part | null): boolean {
  if (track.muted) return false;
  return soloPart === null || track.part === soloPart;
}

/**
 * 編集画面のストアを作る。画面ごとに 1 つ作る（サーバー側で共有しないよう、モジュールの外に置かない）
 */
export function createEditorStore(options: EditorStoreOptions = {}) {
  const random = options.random ?? Math.random;

  return createStore<EditorState>()((set, get) => {
    /** 曲の中身を変え、変える前の曲を履歴に残す（元に戻せる操作はすべてここを通す） */
    const commit = (song: Song) => {
      const { song: before, history } = get();
      set({ song, history: record(history, before) });
    };

    /** 成功したときだけ曲データを入れ替える */
    const apply = (result: EditResult, id: string): ActionResult => {
      if (!result.ok) return result;
      commit(result.song);
      return { ok: true, id };
    };

    return {
      song: options.song ?? createInitialSong(),
      selectedPart: "melody",
      tool: "draw",
      soloPart: null,
      showOtherParts: true,
      playback: "stopped",
      loop: false,
      history: emptyHistory,

      loadSong: (song) => set({ song, history: emptyHistory }),
      selectPart: (selectedPart) => set({ selectedPart }),
      setTool: (tool) => set({ tool }),
      setMuted: (part, muted) => set({ song: updateTrack(get().song, part, { muted }) }),
      setVolume: (part, volume) => {
        const v = Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100;
        if (Number.isNaN(v)) return;
        set({ song: updateTrack(get().song, part, { volume: v }) });
      },
      toggleSolo: (part) => set({ soloPart: get().soloPart === part ? null : part }),
      setShowOtherParts: (showOtherParts) => set({ showOtherParts }),
      setPlayback: (playback) => set({ playback }),
      setLoop: (loop) => set({ loop }),
      updateSettings: ({ tempo, key, bars }) => {
        if (tempo !== undefined && !isValidTempo(tempo)) return false;
        if (key !== undefined && !isValidKey(key)) return false;
        if (bars !== undefined && !isValidBars(bars)) return false;
        const before = get().song;
        let song = before;
        if (bars !== undefined && bars !== song.bars) song = resizeSong(song, bars);
        if (tempo !== undefined && tempo !== song.tempo) song = { ...song, tempo };
        if (key !== undefined && (key.tonic !== song.key.tonic || key.mode !== song.key.mode)) {
          song = { ...song, key: { tonic: key.tonic, mode: key.mode } };
        }
        // 何も変わらないときは履歴に残さない（空の「元に戻す」を作らない）
        if (song !== before) commit(song);
        return true;
      },

      addNote: ({ velocity = DEFAULT_VELOCITY, ...rest }) => {
        // velocity などのチェックは noteEdit の addNote で行う
        const { song, selectedPart } = get();
        const id = createNoteId(collectNoteIds(song), random);
        return apply(addNote(song, selectedPart, { id, velocity, ...rest }), id);
      },
      moveNote: (id, to) => {
        const { song, selectedPart } = get();
        return apply(moveNote(song, selectedPart, id, to), id);
      },
      resizeNote: (id, duration) => {
        const { song, selectedPart } = get();
        return apply(resizeNote(song, selectedPart, id, duration), id);
      },
      deleteNote: (id) => {
        const { song, selectedPart } = get();
        return apply(deleteNote(song, selectedPart, id), id);
      },
      undo: () => {
        const { history, song } = get();
        const result = undo(history, song);
        if (!result) return false;
        set({ history: result.history, song: keepMixer(result.song, song) });
        return true;
      },
      redo: () => {
        const { history, song } = get();
        const result = redo(history, song);
        if (!result) return false;
        set({ history: result.history, song: keepMixer(result.song, song) });
        return true;
      },
    };
  });
}

export type EditorStore = ReturnType<typeof createEditorStore>;
