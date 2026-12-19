import { describe, expect, it } from "vitest";
import type { Part } from "@/lib/song";
import { midiToFrequency } from "./schedule";
import { createPreviewer } from "./previewer";
import { createToneForTest } from "./toneForTest";
import type { PreviewNote } from "./preview";

const note = (part: Part, instrument: string, pitch: number, gain: number): PreviewNote => ({
  part,
  instrument,
  pitch,
  seconds: 0.3,
  velocity: 0.8,
  gain,
});

describe("試聴の部品（10 の 2章、#34）", () => {
  it("同じ音色の 2 つのパートは、別々の音色・音量で鳴らす（後から鳴らしたパートの音量に変わらない）", () => {
    const fake = createToneForTest();
    const previewer = createPreviewer(fake.T);
    previewer.play(note("melody", "lead", 72, 0.5));
    previewer.play(note("chord", "lead", 60, 0.9));

    const melodyVoice = fake.nodes.find((n) => n.played.some((p) => p.note === midiToFrequency(72)));
    const chordVoice = fake.nodes.find((n) => n.played.some((p) => p.note === midiToFrequency(60)));
    expect(melodyVoice).toBeDefined();
    expect(chordVoice).toBeDefined();
    expect(melodyVoice).not.toBe(chordVoice);
    const gains = fake.nodes.map((n) => n.gain.value);
    expect(gains).toContain(0.5);
    expect(gains).toContain(0.9);
  });

  it("同じパートは使い回し、音色 ID が変わったら作り直す", () => {
    const fake = createToneForTest();
    const previewer = createPreviewer(fake.T);
    previewer.play(note("melody", "lead", 72, 0.5));
    const made = fake.nodes.length;
    previewer.play(note("melody", "lead", 74, 0.5));
    expect(fake.nodes).toHaveLength(made);

    previewer.play(note("melody", "pad", 76, 0.5));
    expect(fake.nodes.length).toBeGreaterThan(made);
    const padVoice = fake.nodes.find((n) => n.played.some((p) => p.note === midiToFrequency(76)));
    expect(fake.nodes.slice(0, made)).not.toContain(padVoice);
  });
});
