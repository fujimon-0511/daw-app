import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import { dragTo, finishDrag, startDrag } from "../lib/noteDrag";
import { KEYBOARD_WIDTH } from "../lib/pianoRollLayout";
import { createEditorStore } from "./editorStore";

/** 毎回ちがう乱数（音符 ID が重ならないように） */
const seq = () => {
  let seed = 0;
  return () => (seed += 0.13) % 1;
};
const melody = (song: Song) => song.tracks[0].notes;

function setup(song?: Song) {
  const store = createEditorStore({ song, random: seq() });
  const s = () => store.getState();
  return { store, s };
}

describe("元に戻す・やり直し（#14）", () => {
  it("最初は戻せず、やり直せない。undo・redo は false を返して何もしない", () => {
    const { s } = setup();
    const before = s().song;
    expect(s().history.past).toHaveLength(0);
    expect(s().undo()).toBe(false);
    expect(s().redo()).toBe(false);
    expect(s().song).toBe(before);
  });

  it("音符の追加・移動・長さ変更・削除を 1 つずつ戻し、やり直せる", () => {
    const { s } = setup();
    const songs: Song[] = [s().song];
    const a = s().addNote({ pitch: 72, start: 0, duration: 480 });
    if (!a.ok) throw new Error(a.error);
    songs.push(s().song);
    s().moveNote(a.id, { start: 480, pitch: 74 });
    songs.push(s().song);
    s().resizeNote(a.id, 240);
    songs.push(s().song);
    s().deleteNote(a.id);
    songs.push(s().song);

    for (let i = songs.length - 2; i >= 0; i--) {
      expect(s().undo()).toBe(true);
      expect(s().song).toEqual(songs[i]);
    }
    expect(s().undo()).toBe(false);
    for (let i = 1; i < songs.length; i++) {
      expect(s().redo()).toBe(true);
      expect(s().song).toEqual(songs[i]);
    }
    expect(s().redo()).toBe(false);
  });

  it("失敗した操作は履歴に残さない", () => {
    const { s } = setup();
    s().addNote({ pitch: 20, start: 0, duration: 480 });
    s().deleteNote("n_xxxxxxxx");
    expect(s().updateSettings({ tempo: 999 })).toBe(false);
    expect(s().history.past).toHaveLength(0);
  });

  it("テンポ・キー・小節数の変更を戻せる。まとめて変えたら 1 回で戻る", () => {
    const { s } = setup();
    const before = s().song;
    s().updateSettings({ tempo: 90, key: { tonic: "D", mode: "minor" }, bars: 12 });
    expect(s().history.past).toHaveLength(1);
    s().undo();
    expect(s().song).toEqual(before);
    s().redo();
    expect(s().song).toMatchObject({ tempo: 90, key: { tonic: "D", mode: "minor" }, bars: 12 });
  });

  it("値が変わらない設定の変更は履歴に残さない", () => {
    const { s } = setup();
    const { tempo, key, bars } = s().song;
    expect(s().updateSettings({ tempo, key, bars })).toBe(true);
    expect(s().history.past).toHaveLength(0);
  });

  it("小節数を減らして音符が消えた・切られたときも、1 回で元の音符に戻る", () => {
    const song = structuredClone(createInitialSong());
    song.bars = 4;
    song.tracks[0].notes = [
      { id: "n_cut00001", pitch: 72, start: 1440, duration: 960, velocity: 100 }, // 2 小節目をまたぐ
      { id: "n_gone0001", pitch: 74, start: 5760, duration: 480, velocity: 100 }, // 4 小節目
    ];
    const { s } = setup(song);
    s().updateSettings({ bars: 1 });
    expect(melody(s().song)).toMatchObject([{ id: "n_cut00001", duration: 480 }]);

    s().undo();
    expect(s().song).toEqual(song);
    s().redo();
    expect(s().song.bars).toBe(1);
    expect(melody(s().song)).toHaveLength(1);
  });

  it("戻したあとに新しい操作をすると、やり直しの履歴は消える", () => {
    const { s } = setup();
    s().updateSettings({ tempo: 100 });
    s().updateSettings({ tempo: 110 });
    s().undo();
    expect(s().history.future).toHaveLength(1);
    s().updateSettings({ tempo: 130 });
    expect(s().history.future).toHaveLength(0);
    expect(s().redo()).toBe(false);
    expect(s().song.tempo).toBe(130);
  });

  it("ドラッグ 1 回（途中で何度動かしても）は 1 回の元に戻すで戻る", () => {
    const { store, s } = setup();
    const a = s().addNote({ pitch: 72, start: 480, duration: 480 });
    if (!a.ok) throw new Error(a.error);
    const afterAdd = s().song;
    const pastBefore = s().history.past.length;

    // 音符の真ん中（720 tick）をつかんで、右へ 3 回動かしてから離す
    const x = KEYBOARD_WIDTH + 63;
    let drag = startDrag(store.getState(), { pitch: 72, tick: 720 }, x, 0);
    if (!drag) throw new Error("ドラッグを始められません");
    for (const tick of [960, 1200, 1440]) drag = dragTo(drag, { pitch: 72, tick }, s().song.bars);
    finishDrag(store.getState(), drag);

    expect(s().history.past).toHaveLength(pastBefore + 1);
    expect(melody(s().song)[0].start).toBe(1200);
    s().undo();
    expect(s().song).toEqual(afterAdd);
  });

  it("曲を読み込み直すと、履歴は空になる", () => {
    const { s } = setup();
    s().updateSettings({ tempo: 100 });
    s().undo();
    s().loadSong(createInitialSong());
    expect(s().history).toEqual({ past: [], future: [] });
  });

  it("M・音量・道具・パートの切りかえは履歴に残さない（曲の中身の編集だけを戻す）", () => {
    const { s } = setup();
    s().setMuted("bass", true);
    s().setVolume("bass", 0.5);
    s().setTool("erase");
    s().selectPart("drums");
    expect(s().history.past).toHaveLength(0);
  });

  it("戻しても・やり直しても、今の M・音量はそのまま（巻き戻さない）", () => {
    const { s } = setup();
    s().updateSettings({ tempo: 100 });
    s().setMuted("bass", true);
    s().setVolume("drums", 0.3);
    s().undo();
    expect(s().song.tempo).toBe(120);
    expect(s().song.tracks[2]).toMatchObject({ part: "bass", muted: true });
    expect(s().song.tracks[3]).toMatchObject({ part: "drums", volume: 0.3 });
    s().setMuted("bass", false);
    s().redo();
    expect(s().song.tempo).toBe(100);
    expect(s().song.tracks[2].muted).toBe(false);
  });
});
