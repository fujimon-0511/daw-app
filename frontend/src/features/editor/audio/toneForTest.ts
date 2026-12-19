// テスト用の偽の Tone。音は出さず、Transport に入れた予定と呼ばれた操作を記録する
import type { Tone } from "./instruments";

type Callback = (time: number) => void;

/** 音色・音量の部品の代わり。どの操作も何もしない */
class FakeNode {
  /** 作った部品を書き足す先（createToneForTest ごとに切りかえる） */
  static sink: FakeNode[] = [];
  constructor() {
    FakeNode.sink.push(this);
  }
  gain = { value: 1, rampTo: (v: number) => void (this.gain.value = v) };
  played: { note: number | string; duration: number; time: number; velocity: number }[] = [];
  connect() {
    return this;
  }
  toDestination() {
    return this;
  }
  triggerAttackRelease(note: number | string, duration: number, time = 0, velocity = 1) {
    this.played.push({ note, duration, time, velocity });
  }
  triggerRelease() {}
  releaseAll() {}
  dispose() {}
}

export function createToneForTest() {
  /** この偽物で作った音色・音量の部品（作った順） */
  const nodes: FakeNode[] = [];
  FakeNode.sink = nodes;
  const events: { at: string; callback: Callback }[] = [];
  const transport = {
    PPQ: 192,
    bpm: { value: 120 },
    loop: false,
    loopStart: "" as string,
    loopEnd: "" as string,
    ticks: 0,
    state: "stopped" as "stopped" | "started" | "paused",
    setLoopPoints(start: string, end: string) {
      this.loopStart = start;
      this.loopEnd = end;
      return this;
    },
    cancel() {
      events.length = 0;
      return this;
    },
    schedule(callback: Callback, at: string) {
      events.push({ at, callback });
      return events.length;
    },
    start() {
      this.state = "started";
      return this;
    },
    pause() {
      this.state = "paused";
      return this;
    },
    stop() {
      this.state = "stopped";
      return this;
    },
  };
  const tone = {
    /** Tone.start（音を出せる状態にする）を呼んだ回数 */
    startCalls: 0,
    /** 音を出せる状態か（AudioContext の state）。Tone.start を呼ぶと running になる */
    contextState: "suspended" as "suspended" | "running",
    start: async () => {
      tone.startCalls++;
      tone.contextState = "running";
    },
    now: () => 0,
    getContext: () => ({ state: tone.contextState }),
    getTransport: () => transport,
    getDraw: () => ({ schedule: (fn: () => void) => fn() }),
    Gain: FakeNode,
    Synth: FakeNode,
    PolySynth: FakeNode,
    MonoSynth: FakeNode,
    MembraneSynth: FakeNode,
    NoiseSynth: FakeNode,
    MetalSynth: FakeNode,
  };
  return { tone, T: tone as unknown as Tone, transport, events, nodes };
}
