// 試聴の部品（10 の 2章）。再生の部品（player.ts）とは別の音色・音量を持ち、Transport を使わずに今すぐ鳴らす。
// 再生中に置いても、再生の音色（単音のシンセなど）とぶつからない
import type * as ToneModule from "tone";
import type { Part } from "@/lib/song";
import { createVoice, type Tone, type Voice } from "./instruments";
import type { PreviewNote } from "./preview";

export type Previewer = {
  /** 今すぐ鳴らす。利用者の操作（クリックなど）の中で呼ぶ */
  play: (note: PreviewNote) => void;
  dispose: () => void;
};

type Channel = { instrument: string; voice: Voice; gain: ToneModule.Gain };

export function createPreviewer(T: Tone): Previewer {
  // パートごとに 1 つ作って使い回す（player.ts と同じ考え方）。
  // 音色 ID ごとにすると、同じ音色の 2 つのパートで、鳴っている途中の音量が後から鳴らしたパートの値に変わる（#34）
  const channels = new Map<Part, Channel>();

  /** パートの音色と出口（音量）を用意する。音色 ID が変わったら作り直す */
  const channelOf = (part: Part, instrument: string): Channel => {
    const found = channels.get(part);
    if (found && found.instrument === instrument) return found;
    if (found) {
      found.voice.dispose();
      found.gain.dispose();
    }
    const gain = new T.Gain(1).toDestination();
    const voice = createVoice(T, instrument);
    voice.output.connect(gain);
    const channel = { instrument, voice, gain };
    channels.set(part, channel);
    return channel;
  };

  return {
    play: (note) => {
      try {
        // まだ音を出せない状態なら、操作の中ですぐ（await をはさまずに）始める（Safari 対策。10 の 2章）。
        // 許されなかったときは鳴らないだけにする
        if (T.getContext().state !== "running") T.start().catch(() => {});
        const { voice, gain } = channelOf(note.part, note.instrument);
        gain.gain.value = note.gain;
        voice.play(note.pitch, note.seconds, T.now(), note.velocity);
      } catch {
        // 試聴が鳴らせなくても、編集は止めない
      }
    },
    dispose: () => {
      channels.forEach((c) => {
        c.voice.dispose();
        c.gain.dispose();
      });
      channels.clear();
    },
  };
}
