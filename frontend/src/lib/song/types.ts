// 曲データの型（01 曲データ定義。形の正解は shared/song.schema.json）

/** パートの種類。tracks はこの順番で 1 つずつ並ぶ（01 の 4.3） */
export const PARTS = ["melody", "chord", "bass", "drums"] as const;
export type Part = (typeof PARTS)[number];

/** 主音（# に統一。01 の 4.2） */
export type Tonic =
  | "C"
  | "C#"
  | "D"
  | "D#"
  | "E"
  | "F"
  | "F#"
  | "G"
  | "G#"
  | "A"
  | "A#"
  | "B";

export type Mode = "major" | "minor";

export type SongKey = {
  tonic: Tonic;
  mode: Mode;
};

/** 拍子。今は 4/4 だけ（01 の 4.1） */
export type TimeSignature = {
  numerator: 4;
  denominator: 4;
};

/** 音符（01 の 4.4）。start と duration は tick */
export type Note = {
  /** `n_` ＋ 英小文字・数字 8 文字 */
  id: string;
  /** MIDI ノート番号（60 = 真ん中のド） */
  pitch: number;
  start: number;
  duration: number;
  /** 音の強さ 1〜127 */
  velocity: number;
};

/** トラック（01 の 4.3） */
export type Track = {
  part: Part;
  /** 音色 ID（10 音声・再生設計で決める） */
  instrument: string;
  /** 0.0〜1.0 */
  volume: number;
  muted: boolean;
  notes: Note[];
};

/** 曲（01 の 4.1） */
export type Song = {
  schemaVersion: 1;
  /** BPM 40〜240 */
  tempo: number;
  key: SongKey;
  timeSignature: TimeSignature;
  /** 小節数 1〜32 */
  bars: number;
  /** melody → chord → bass → drums の 4 つ */
  tracks: [Track, Track, Track, Track];
};
