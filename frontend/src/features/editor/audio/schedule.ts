// 音の予定の組み立て（10 の 2章）。Tone.js を使わない純粋な関数だけを置き、テストで確かめる
import { PPQ, songLengthTicks, type Part, type Song, type Track } from "@/lib/song";
import { isAudible } from "../store/editorStore";

/** 鳴らす音符 1 つ分 */
export type ScheduledNote = {
  part: Part;
  /** 音色 ID（track.instrument） */
  instrument: string;
  pitch: number;
  startTick: number;
  durationTicks: number;
  /** 音の強さ 0〜1（velocity ÷ 127） */
  velocity: number;
};

/** tick → 秒（01 の 2章：秒 = tick ÷ 480 × 60 ÷ テンポ） */
export function ticksToSeconds(ticks: number, tempo: number): number {
  return ((ticks / PPQ) * 60) / tempo;
}

/** ループの範囲（tick）。S1 は曲の頭から終わりまで */
export function loopRange(song: Song): { startTick: number; endTick: number } {
  return { startTick: 0, endTick: songLengthTicks(song) };
}

/** MIDI ノート番号 → 周波数（Hz。69 = A4 = 440Hz） */
export function midiToFrequency(pitch: number): number {
  return 440 * 2 ** ((pitch - 69) / 12);
}

/** パートの音量（track.volume をそのまま 0〜1 の倍率にする） */
export function partGain(track: Track): number {
  return Math.min(1, Math.max(0, track.volume));
}

/**
 * 曲データから鳴らす音符の一覧を作る。
 * 鳴らさないパート（isAudible：M は S より優先）は入れない。曲の終わりから後ろは切る。並びは開始の早い順
 */
export function buildSchedule(song: Song, soloPart: Part | null): ScheduledNote[] {
  const end = songLengthTicks(song);
  const notes: ScheduledNote[] = [];
  for (const track of song.tracks) {
    if (!isAudible(track, soloPart)) continue;
    for (const n of track.notes) {
      if (n.start >= end) continue;
      notes.push({
        part: track.part,
        instrument: track.instrument,
        pitch: n.pitch,
        startTick: n.start,
        durationTicks: Math.min(n.duration, end - n.start),
        velocity: n.velocity / 127,
      });
    }
  }
  return notes.sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
}

/**
 * パートの出口の音量。鳴らさないパート（isAudible）は 0 にして、鳴り続けている音（コードの伸ばしなど）もすぐ消す
 */
export function outputGain(track: Track, soloPart: Part | null): number {
  return isAudible(track, soloPart) ? partGain(track) : 0;
}
