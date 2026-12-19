// 試聴の部品（10 の 2章）。再生の部品（player.ts）とは別の音色・音量を持ち、Transport を使わずに今すぐ鳴らす。
// 再生中に置いても、再生の音色（単音のシンセなど）とぶつからない
import type * as ToneModule from "tone";
import { createVoice, type Tone, type Voice } from "./instruments";
import type { PreviewNote } from "./preview";

export type Previewer = {
  /** 今すぐ鳴らす。利用者の操作（クリックなど）の中で呼ぶ */
  play: (note: PreviewNote) => void;
  dispose: () => void;
};

type Channel = { voice: Voice; gain: ToneModule.Gain };

export function createPreviewer(T: Tone): Previewer {
  // 音色 ID ごとに 1 つ作って使い回す
  const channels = new Map<string, Channel>();

  const channelOf = (instrument: string): Channel => {
    const found = channels.get(instrument);
    if (found) return found;
    const gain = new T.Gain(1).toDestination();
    const voice = createVoice(T, instrument);
    voice.output.connect(gain);
    const channel = { voice, gain };
    channels.set(instrument, channel);
    return channel;
  };

  return {
    play: (note) => {
      try {
        // まだ音を出せない状態なら、操作の中ですぐ（await をはさまずに）始める（Safari 対策。10 の 2章）。
        // 許されなかったときは鳴らないだけにする
        if (T.getContext().state !== "running") T.start().catch(() => {});
        const { voice, gain } = channelOf(note.instrument);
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
