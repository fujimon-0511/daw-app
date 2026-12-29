// editor 機能の外に公開するもの（13 の 2.2）
export {
  createEditorStore,
  type ActionResult,
  type EditorState,
  type EditorStore,
  type EditorTool,
} from "./store/editorStore";
export { EditorScreen } from "./components/EditorScreen";
export type { SongPersistence } from "./save/SaveProvider";
export { createDenseSong } from "./lib/sampleSongs";
export type { EditError } from "./lib/noteEdit";
