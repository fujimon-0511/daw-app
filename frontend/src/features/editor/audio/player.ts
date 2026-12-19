// 再生の部品（10 の 2章）。Tone の Transport に音符の予定を入れ、再生・一時停止・停止・ループをする。
// どの音をいつ鳴らすかは schedule.ts の純粋な関数で組み立てる
import type * as ToneModule from "tone";
import { PPQ, type Part, type Song } from "@/lib/song";
import { createVoice, type Tone, type Voice } from "./instruments";
import { buildSchedule, loopRange, outputGain, ticksToSeconds } from "./schedule";

/** 再生の状態：止まっている・鳴っている・一時停止 */
export type PlaybackState = "stopped" | "playing" | "paused";

/** 再生に使う値。変わるたびに update で渡す */
export type PlayerInput = { song: Song; soloPart: Part | null; loop: boolean };

export type Player = {
  /** 曲データ・ソロ・ループが変わったら呼ぶ。音量を変え、予定を入れ直す（再生中でも位置はそのまま） */
  update: (input: PlayerInput) => void;
  play: () => void;
  pause: () => void;
  /** 止めて頭に戻す */
  stop: () => void;
  /** 今の再生位置（tick） */
  positionTicks: () => number;
  dispose: () => void;
};

type Channel = { instrument: string; voice: Voice; gain: ToneModule.Gain };

/** 音量を変えるときにかける秒（いきなり変えると「プツッ」と鳴るため） */
const GAIN_RAMP_SECONDS = 0.02;

/**
 * 再生の部品を作る。T は Tone（テストでは偽物）。
 * onEnd は、ループしないで曲の終わりまで来て止まったときに呼ぶ
 */
export function createPlayer(T: Tone, input: PlayerInput, onEnd: () => void): Player {
  const transport = T.getTransport();
  // tick をそのまま Transport の時刻に使う（"480i" ＝ 480 tick）。テンポを変えても位置がずれない
  transport.PPQ = PPQ;
  const channels = new Map<Part, Channel>();

  /** パートの音色と出口（音量）を用意する。音色 ID が変わったら作り直す */
  const channelOf = (part: Part, instrument: string): Channel => {
    const found = channels.get(part);
    if (found && found.instrument === instrument) return found;
    if (found) {
      found.voice.dispose();
      found.gain.dispose();
    }
    const gain = new T.Gain(0).toDestination();
    const voice = createVoice(T, instrument);
    voice.output.connect(gain);
    const channel = { instrument, voice, gain };
    channels.set(part, channel);
    return channel;
  };

  const releaseAll = () => channels.forEach((c) => c.voice.release());

  const stop = () => {
    transport.stop();
    transport.ticks = 0;
    releaseAll();
  };

  const update = ({ song, soloPart, loop }: PlayerInput) => {
    for (const track of song.tracks) {
      channelOf(track.part, track.instrument).gain.gain.rampTo(
        outputGain(track, soloPart),
        GAIN_RAMP_SECONDS,
      );
    }
    transport.bpm.value = song.tempo;
    const range = loopRange(song);
    transport.setLoopPoints(`${range.startTick}i`, `${range.endTick}i`);
    transport.loop = loop;

    transport.cancel(0);
    for (const n of buildSchedule(song, soloPart)) {
      const voice = channels.get(n.part)!.voice;
      const seconds = ticksToSeconds(n.durationTicks, song.tempo);
      transport.schedule((time) => voice.play(n.pitch, seconds, time, n.velocity), `${n.startTick}i`);
    }
    if (!loop) {
      // 曲の終わりで止める。画面の切りかえは、音の時刻に合わせて Draw で行う
      transport.schedule((time) => {
        T.getDraw().schedule(() => {
          stop();
          onEnd();
        }, time);
      }, `${range.endTick}i`);
    }
    // 小節数を減らして、今の位置が新しい終わりより後ろになったとき（終わりの予定はもう来ない）。
    // ループなら頭に戻し、ループしないなら終わりまで来たのと同じに止める
    if (transport.state !== "stopped" && transport.ticks >= range.endTick) {
      if (loop) {
        transport.ticks = range.startTick;
      } else {
        stop();
        onEnd();
      }
    }
  };

  update(input);

  return {
    update,
    play: () => transport.start(),
    pause: () => {
      transport.pause();
      releaseAll();
    },
    stop,
    positionTicks: () => transport.ticks,
    dispose: () => {
      stop();
      transport.cancel(0);
      channels.forEach((c) => {
        c.voice.dispose();
        c.gain.dispose();
      });
      channels.clear();
    },
  };
}
