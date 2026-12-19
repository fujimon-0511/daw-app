// 音色（10 の 3章）。メロディ・コード・ベースはシンセ音、ドラムはブラウザの中で作る音（音源ファイルは使わない）
import type * as ToneModule from "tone";
import { midiToFrequency } from "./schedule";

export type Tone = typeof ToneModule;

/** 1 つの音色。output をパートの音量につなぐ */
export type Voice = {
  output: ToneModule.ToneAudioNode;
  /** pitch の音を time（秒。AudioContext の時刻）から duration 秒だけ鳴らす。velocity は 0〜1 */
  play: (pitch: number, duration: number, time: number, velocity: number) => void;
  /** 鳴っている音を止める（一時停止・停止のとき。伸ばしている音が残らないように） */
  release: () => void;
  dispose: () => void;
};

/** ドラムの音の作り方（02 の 4.3 の 15 種類） */
export type DrumVoice =
  | { kind: "membrane"; frequency: number; decay: number }
  | { kind: "noise"; noise: "white" | "pink"; decay: number }
  | { kind: "metal"; frequency: number; decay: number }
  | { kind: "tone"; frequency: number; decay: number };

/** ドラムの音（key は pitch）。decay は音が消えるまでの秒 */
export const DRUM_VOICES: Readonly<Record<number, DrumVoice>> = {
  36: { kind: "membrane", frequency: 50, decay: 0.4 }, // キック
  37: { kind: "membrane", frequency: 400, decay: 0.05 }, // サイドスティック
  38: { kind: "noise", noise: "white", decay: 0.15 }, // スネア
  39: { kind: "noise", noise: "pink", decay: 0.1 }, // クラップ
  41: { kind: "membrane", frequency: 80, decay: 0.4 }, // フロアタム
  45: { kind: "membrane", frequency: 100, decay: 0.35 }, // ロータム
  47: { kind: "membrane", frequency: 125, decay: 0.3 }, // ミッドタム
  50: { kind: "membrane", frequency: 160, decay: 0.3 }, // ハイタム
  42: { kind: "metal", frequency: 400, decay: 0.05 }, // ハイハット（クローズ）
  44: { kind: "metal", frequency: 400, decay: 0.03 }, // ハイハット（ペダル）
  46: { kind: "metal", frequency: 400, decay: 0.3 }, // ハイハット（オープン）
  49: { kind: "metal", frequency: 300, decay: 1.2 }, // クラッシュ
  51: { kind: "metal", frequency: 500, decay: 0.8 }, // ライド
  54: { kind: "metal", frequency: 700, decay: 0.15 }, // タンバリン
  56: { kind: "tone", frequency: 560, decay: 0.1 }, // カウベル
};

/** Tone の単音のシンセは、同じ時刻に 2 回鳴らすとエラーになる。重なったときはその音を飛ばす */
function safely(fn: () => void) {
  try {
    fn();
  } catch {
    // 鳴らせなかった 1 音は飛ばす（再生は止めない）
  }
}

function drumKit(T: Tone): Voice {
  const output = new T.Gain(1);
  const sounds = new Map<number, Voice["play"]>();
  const nodes: { dispose: () => void }[] = [output];

  for (const [key, d] of Object.entries(DRUM_VOICES)) {
    const pitch = Number(key);
    if (d.kind === "membrane") {
      const s = new T.MembraneSynth({
        envelope: { attack: 0.001, decay: d.decay, sustain: 0, release: 0.05 },
      }).connect(output);
      nodes.push(s);
      sounds.set(pitch, (_, dur, time, vel) =>
        s.triggerAttackRelease(d.frequency, Math.min(dur, d.decay), time, vel),
      );
    } else if (d.kind === "noise") {
      const s = new T.NoiseSynth({
        noise: { type: d.noise },
        envelope: { attack: 0.001, decay: d.decay, sustain: 0 },
      }).connect(output);
      nodes.push(s);
      sounds.set(pitch, (_, dur, time, vel) =>
        s.triggerAttackRelease(Math.min(dur, d.decay), time, vel),
      );
    } else if (d.kind === "metal") {
      const s = new T.MetalSynth({
        envelope: { attack: 0.001, decay: d.decay, release: 0.05 },
        harmonicity: 5.1,
        modulationIndex: 32,
        resonance: 4000,
        octaves: 1.5,
        volume: -18,
      }).connect(output);
      nodes.push(s);
      sounds.set(pitch, (_, dur, time, vel) =>
        s.triggerAttackRelease(d.frequency, Math.min(dur, d.decay), time, vel),
      );
    } else {
      const s = new T.Synth({
        oscillator: { type: "square" },
        envelope: { attack: 0.001, decay: d.decay, sustain: 0, release: 0.05 },
        volume: -12,
      }).connect(output);
      nodes.push(s);
      sounds.set(pitch, (_, dur, time, vel) =>
        s.triggerAttackRelease(d.frequency, Math.min(dur, d.decay), time, vel),
      );
    }
  }

  return {
    output,
    play: (pitch, dur, time, vel) => {
      const sound = sounds.get(pitch);
      if (sound) safely(() => sound(pitch, dur, time, vel));
    },
    release: () => {}, // ドラムはすぐ消える音だけなので何もしない
    dispose: () => nodes.forEach((n) => n.dispose()),
  };
}

/** シンセ音の音色を 1 つの Voice にする */
function synthVoice(
  synth: ToneModule.Synth | ToneModule.MonoSynth | ToneModule.PolySynth,
): Voice {
  return {
    output: synth,
    play: (pitch, dur, time, vel) =>
      safely(() => synth.triggerAttackRelease(midiToFrequency(pitch), dur, time, vel)),
    release: () =>
      safely(() => ("releaseAll" in synth ? synth.releaseAll() : synth.triggerRelease())),
    dispose: () => synth.dispose(),
  };
}

/** 音色 ID（01 の 4.3 の instrument）から音色を作る。知らない ID はメロディの音色にする */
export function createVoice(T: Tone, instrument: string): Voice {
  switch (instrument) {
    case "drumkit":
      return drumKit(T);
    case "pad":
      return synthVoice(
        new T.PolySynth(T.Synth, {
          oscillator: { type: "triangle" },
          envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.4 },
          volume: -10,
        }),
      );
    case "bass":
      return synthVoice(
        new T.MonoSynth({
          oscillator: { type: "sawtooth" },
          envelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.1 },
          filterEnvelope: { attack: 0.01, decay: 0.2, sustain: 0.3, baseFrequency: 200, octaves: 2.5 },
          volume: -6,
        }),
      );
    case "lead":
    default:
      return synthVoice(
        new T.Synth({
          oscillator: { type: "square" },
          envelope: { attack: 0.01, decay: 0.1, sustain: 0.6, release: 0.15 },
          volume: -14,
        }),
      );
  }
}
