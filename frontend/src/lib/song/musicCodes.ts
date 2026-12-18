// 音楽データ（02）の読み込み。値は shared/music-codes.json だけが正解で、ここに書き写さない
import musicCodes from "../../../../shared/music-codes.json";
import type { Part } from "./types";

export type Polyphony = "mono" | "poly";

export type PartDefinition = {
  part: Part;
  label: string;
  /** mono = 単音（V-09）、poly = 同時に複数 */
  polyphony: Polyphony;
  defaultInstrument: string;
  /** 音域（V-04）。drums は null で、drumPitches だけ置ける */
  range: { min: number; max: number; center: number } | null;
};

export const partDefinitions: readonly PartDefinition[] =
  musicCodes.parts as PartDefinition[];

export function getPartDefinition(part: Part): PartDefinition {
  const found = partDefinitions.find((p) => p.part === part);
  if (!found) {
    throw new Error(`music-codes.json に part "${part}" がありません`);
  }
  return found;
}

/** ドラムパートに置ける pitch（02 の 4.3 の 15 種類） */
export const drumPitches: ReadonlySet<number> = new Set(
  musicCodes.drums.sounds.map((s) => s.pitch),
);

/** そのパートに置ける高さか（V-04） */
export function isPitchAllowed(part: Part, pitch: number): boolean {
  if (part === "drums") return drumPitches.has(pitch);
  const range = getPartDefinition(part).range;
  return range !== null && pitch >= range.min && pitch <= range.max;
}
