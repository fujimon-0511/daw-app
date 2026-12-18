// 音符の追加・移動・長さ変更・削除（09 の 3章）。曲データは書きかえず、新しい曲データを返す
import {
  getPartDefinition,
  isPitchAllowed,
  MAX_NOTES_PER_TRACK,
  MIN_DURATION,
  songLengthTicks,
  sortNotes,
  type Note,
  type Part,
  type Song,
} from "@/lib/song";

/** 操作できなかった理由 */
export type EditError =
  | "NOTE_NOT_FOUND" // その ID の音符が無い
  | "PITCH_OUT_OF_RANGE" // パートの音域の外（V-04）
  | "OUT_OF_SONG" // 曲の外にはみ出す（V-03）
  | "TOO_SHORT" // 32 分音符より短くなる
  | "SAME_PITCH_OVERLAP" // 同じ高さの音符と重なる（V-06）
  | "NOTE_OVERLAP" // 単音のパートで、ほかの音符を 32 分音符より短くしてしまう（同じ開始位置など）
  | "TOO_MANY_NOTES" // 1 パートの上限（V-07）
  | "INVALID_VALUE"; // 整数でない、velocity が 1〜127 の外

export type EditResult = { ok: true; song: Song } | { ok: false; error: EditError };

const end = (n: Note) => n.start + n.duration;

function replaceNotes(song: Song, part: Part, notes: Note[]): Song {
  const tracks = song.tracks.map((t) =>
    t.part === part ? { ...t, notes: sortNotes(notes) } : t,
  ) as Song["tracks"];
  return { ...song, tracks };
}

/**
 * 1 つの音符を、パートのルール（01 の 4.5）を守って置く。
 * - 単音のパート（melody・bass）：前から鳴っている音符は、新しい音符の開始位置までに短くする
 *   （短くした結果 32 分音符より短くなる音符があるとき＝同じ開始位置などは置かない）。後ろの音符にぶつかるときは、
 *   新しい音符の方をその手前までに短くする（ほかの音符を勝手に消さないため）
 * - 和音のパート（chord・drums）：同じ高さの音符と重なるときは置かない（V-06）
 */
function placeNote(song: Song, part: Part, others: readonly Note[], note: Note): EditResult {
  if (![note.start, note.duration, note.pitch].every(Number.isInteger)) {
    return { ok: false, error: "INVALID_VALUE" };
  }
  if (!isPitchAllowed(part, note.pitch)) return { ok: false, error: "PITCH_OUT_OF_RANGE" };
  if (note.duration < MIN_DURATION) return { ok: false, error: "TOO_SHORT" };
  if (note.start < 0 || end(note) > songLengthTicks(song)) {
    return { ok: false, error: "OUT_OF_SONG" };
  }

  let placed = note;
  let notes: Note[];

  if (getPartDefinition(part).polyphony === "mono") {
    // 後ろの音符にぶつからないよう、新しい音符の終わりを縮める
    const nextStart = Math.min(
      end(note),
      ...others.filter((n) => n.start > note.start).map((n) => n.start),
    );
    placed = { ...note, duration: nextStart - note.start };
    if (placed.duration < MIN_DURATION) return { ok: false, error: "TOO_SHORT" };

    // 前から鳴っている音符を、新しい音符の開始位置までに縮める。短くなりすぎる音符があれば置かない（消さないため）
    const sounding = (n: Note) => n.start <= note.start && end(n) > note.start;
    if (others.some((n) => sounding(n) && note.start - n.start < MIN_DURATION)) {
      return { ok: false, error: "NOTE_OVERLAP" };
    }
    notes = others.map((n) => (sounding(n) ? { ...n, duration: note.start - n.start } : n));
  } else {
    const clash = others.some(
      (n) => n.pitch === note.pitch && n.start < end(note) && note.start < end(n),
    );
    if (clash) return { ok: false, error: "SAME_PITCH_OVERLAP" };
    notes = [...others];
  }

  if (notes.length >= MAX_NOTES_PER_TRACK) return { ok: false, error: "TOO_MANY_NOTES" };
  return { ok: true, song: replaceNotes(song, part, [...notes, placed]) };
}

function notesOf(song: Song, part: Part): Note[] {
  return song.tracks.find((t) => t.part === part)?.notes ?? [];
}

/** velocity が 1〜127 の整数か（01 の 4.4） */
const isValidVelocity = (v: number) => Number.isInteger(v) && v >= 1 && v <= 127;

/** 音符を足す。id は呼び出し側で作る（createNoteId） */
export function addNote(song: Song, part: Part, note: Note): EditResult {
  if (!isValidVelocity(note.velocity)) return { ok: false, error: "INVALID_VALUE" };
  return placeNote(song, part, notesOf(song, part), note);
}

/** 音符を別の場所・高さに動かす */
export function moveNote(
  song: Song,
  part: Part,
  id: string,
  to: { start: number; pitch: number },
): EditResult {
  const current = notesOf(song, part).find((n) => n.id === id);
  if (!current) return { ok: false, error: "NOTE_NOT_FOUND" };
  const others = notesOf(song, part).filter((n) => n.id !== id);
  return placeNote(song, part, others, { ...current, ...to });
}

/** 音符の長さを変える */
export function resizeNote(song: Song, part: Part, id: string, duration: number): EditResult {
  const current = notesOf(song, part).find((n) => n.id === id);
  if (!current) return { ok: false, error: "NOTE_NOT_FOUND" };
  const others = notesOf(song, part).filter((n) => n.id !== id);
  return placeNote(song, part, others, { ...current, duration });
}

/** 音符を消す */
export function deleteNote(song: Song, part: Part, id: string): EditResult {
  const notes = notesOf(song, part);
  if (!notes.some((n) => n.id === id)) return { ok: false, error: "NOTE_NOT_FOUND" };
  return {
    ok: true,
    song: replaceNotes(
      song,
      part,
      notes.filter((n) => n.id !== id),
    ),
  };
}
