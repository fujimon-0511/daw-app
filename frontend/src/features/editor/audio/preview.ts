// 置いた音・押した鍵盤の音を短く鳴らす（試聴。10 の 2章）。何を鳴らすかを決める、Tone を使わない純粋な関数
import { DEFAULT_VELOCITY, type Part, type Song } from "@/lib/song";
import { isAudible } from "../store/editorStore";
import { partGain } from "./schedule";

/** 試聴で鳴らす長さ（秒）。置いた音符の長さに関係なく短く鳴らす */
export const PREVIEW_SECONDS = 0.3;

/** ドラッグ中に続けて鳴らすときの最短の間隔（ミリ秒）。速く動かしても鳴らしすぎないように */
export const PREVIEW_INTERVAL_MS = 80;

/** 試聴で鳴らす音 1 つ分 */
export type PreviewNote = {
  part: Part;
  /** 音色 ID（track.instrument） */
  instrument: string;
  pitch: number;
  seconds: number;
  /** 音の強さ 0〜1（velocity ÷ 127） */
  velocity: number;
  /** パートの音量（track.volume） */
  gain: number;
};

/**
 * part の pitch を試聴で鳴らすときの音。鳴らさないパート（isAudible：M は S より優先）なら null
 */
export function previewNoteOf(
  song: Song,
  part: Part,
  pitch: number,
  soloPart: Part | null,
  velocity: number = DEFAULT_VELOCITY,
): PreviewNote | null {
  const track = song.tracks.find((t) => t.part === part);
  if (!track || !isAudible(track, soloPart)) return null;
  return {
    part,
    instrument: track.instrument,
    pitch,
    seconds: PREVIEW_SECONDS,
    velocity: velocity / 127,
    gain: partGain(track),
  };
}

/** 前に試聴で鳴らした高さと時刻（ミリ秒） */
export type PreviewMark = { pitch: number; at: number };

/**
 * ドラッグ中に、今の高さを鳴らすか。前と同じ高さ（横に動かしただけ）や、
 * 前に鳴らしてから PREVIEW_INTERVAL_MS たっていないときは鳴らさない
 */
export function shouldPreviewAgain(last: PreviewMark | null, pitch: number, now: number): boolean {
  if (!last) return true;
  return pitch !== last.pitch && now - last.at >= PREVIEW_INTERVAL_MS;
}
