// 編集画面の状態（09 の 2章）。曲データ・選んでいるパート・道具を Zustand で持つ
import { createStore } from "zustand/vanilla";
import {
  collectNoteIds,
  createInitialSong,
  createNoteId,
  DEFAULT_VELOCITY,
  type Part,
  type Song,
} from "@/lib/song";
import {
  addNote,
  deleteNote,
  moveNote,
  resizeNote,
  type EditError,
  type EditResult,
} from "../lib/noteEdit";

/** 道具：書く・選ぶ・消す（06 の編集画面のツールバー） */
export type EditorTool = "draw" | "select" | "erase";

/** 操作の結果。成功なら足した音符などの id、失敗なら理由 */
export type ActionResult = { ok: true; id: string } | { ok: false; error: EditError };

export type EditorState = {
  song: Song;
  selectedPart: Part;
  tool: EditorTool;

  /** 読み込んだ曲（または初期データ）に入れ替える */
  loadSong: (song: Song) => void;
  selectPart: (part: Part) => void;
  setTool: (tool: EditorTool) => void;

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
};

export type EditorStoreOptions = {
  /** 最初の曲データ。省くと初期データ（01 の 4.8） */
  song?: Song;
  /** 音符 ID の乱数。テストで差し替える */
  random?: () => number;
};

/**
 * 編集画面のストアを作る。画面ごとに 1 つ作る（サーバー側で共有しないよう、モジュールの外に置かない）
 */
export function createEditorStore(options: EditorStoreOptions = {}) {
  const random = options.random ?? Math.random;

  return createStore<EditorState>()((set, get) => {
    /** 成功したときだけ曲データを入れ替える */
    const apply = (result: EditResult, id: string): ActionResult => {
      if (!result.ok) return result;
      set({ song: result.song });
      return { ok: true, id };
    };

    return {
      song: options.song ?? createInitialSong(),
      selectedPart: "melody",
      tool: "draw",

      loadSong: (song) => set({ song }),
      selectPart: (selectedPart) => set({ selectedPart }),
      setTool: (tool) => set({ tool }),

      addNote: ({ velocity = DEFAULT_VELOCITY, ...rest }) => {
        if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) {
          return { ok: false, error: "INVALID_VALUE" };
        }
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
    };
  });
}

export type EditorStore = ReturnType<typeof createEditorStore>;
