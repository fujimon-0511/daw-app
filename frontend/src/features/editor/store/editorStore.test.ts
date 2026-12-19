import { describe, expect, it } from "vitest";
import { validateSong as validate } from "@/lib/song/schemaForTest";
import { createInitialSong } from "@/lib/song";
import { createEditorStore, isAudible } from "./editorStore";

describe("createEditorStore", () => {
  it("最初は初期データ・メロディ・書く道具", () => {
    const state = createEditorStore().getState();
    expect(state.song).toEqual(createInitialSong());
    expect(state.selectedPart).toBe("melody");
    expect(state.tool).toBe("draw");
  });

  it("パートと道具を切りかえられる", () => {
    const store = createEditorStore();
    store.getState().selectPart("drums");
    store.getState().setTool("erase");
    expect(store.getState().selectedPart).toBe("drums");
    expect(store.getState().tool).toBe("erase");
  });

  it("選んでいるパートに音符を足し、ID を付ける（velocity の初期値は 100）", () => {
    const store = createEditorStore();
    store.getState().selectPart("chord");
    const result = store.getState().addNote({ pitch: 60, start: 0, duration: 1920 });
    expect(result.ok).toBe(true);
    const notes = store.getState().song.tracks[1].notes;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ pitch: 60, start: 0, duration: 1920, velocity: 100 });
    expect(notes[0].id).toMatch(/^n_[a-z0-9]{8}$/);
    expect(result.ok && result.id).toBe(notes[0].id);
  });

  it("音符の追加・移動・長さ変更・削除ができ、結果はスキーマに通る", () => {
    const store = createEditorStore();
    const s = () => store.getState();
    const a = s().addNote({ pitch: 72, start: 0, duration: 480 });
    const b = s().addNote({ pitch: 74, start: 960, duration: 480 });
    if (!a.ok || !b.ok) throw new Error("追加に失敗しました");

    expect(s().moveNote(b.id, { start: 480, pitch: 76 }).ok).toBe(true);
    expect(s().resizeNote(a.id, 240).ok).toBe(true);
    expect(s().song.tracks[0].notes).toMatchObject([
      { id: a.id, start: 0, duration: 240 },
      { id: b.id, start: 480, pitch: 76 },
    ]);
    expect(validate(s().song), JSON.stringify(validate.errors)).toBe(true);

    expect(s().deleteNote(a.id).ok).toBe(true);
    expect(s().song.tracks[0].notes.map((n) => n.id)).toEqual([b.id]);
  });

  it("できない操作は失敗を返し、曲データを変えない", () => {
    const store = createEditorStore();
    const before = store.getState().song;
    expect(store.getState().addNote({ pitch: 20, start: 0, duration: 480 })).toEqual({
      ok: false,
      error: "PITCH_OUT_OF_RANGE",
    });
    expect(store.getState().deleteNote("n_xxxxxxxx")).toEqual({
      ok: false,
      error: "NOTE_NOT_FOUND",
    });
    expect(store.getState().song).toBe(before);
  });

  it("velocity が 1〜127 の整数でないときは足さない", () => {
    const store = createEditorStore();
    const before = store.getState().song;
    for (const velocity of [0, 128, 64.5, Number.NaN]) {
      expect(store.getState().addNote({ pitch: 72, start: 0, duration: 480, velocity })).toEqual({
        ok: false,
        error: "INVALID_VALUE",
      });
    }
    expect(store.getState().song).toBe(before);
    expect(store.getState().addNote({ pitch: 72, start: 0, duration: 480, velocity: 127 }).ok).toBe(
      true,
    );
  });

  it("新しい ID は曲の中の ID と重ならない（V-05）", () => {
    let calls = 0;
    // 最初の 8 回は 0（a）、そのあとは 0.99（9）
    const random = () => (calls++ < 8 ? 0 : 0.99);
    const song = createInitialSong();
    song.tracks[2].notes.push({ id: "n_aaaaaaaa", pitch: 36, start: 0, duration: 480, velocity: 100 });
    const store = createEditorStore({ song, random });
    const result = store.getState().addNote({ pitch: 72, start: 0, duration: 480 });
    expect(result).toEqual({ ok: true, id: "n_99999999" });
  });

  it("loadSong で曲データを入れ替える", () => {
    const store = createEditorStore();
    const song = { ...createInitialSong(), tempo: 90 };
    store.getState().loadSong(song);
    expect(store.getState().song.tempo).toBe(90);
  });

  it("M・音量は曲データに入り、S・薄く表示は画面だけの状態（#11）", () => {
    const store = createEditorStore();
    const s = () => store.getState();
    expect(s().soloPart).toBeNull();
    expect(s().showOtherParts).toBe(true);

    s().setMuted("bass", true);
    s().setVolume("chord", 0.456);
    s().setVolume("drums", 2);
    expect(s().song.tracks.map((t) => [t.muted, t.volume])).toEqual([
      [false, 0.8],
      [false, 0.46],
      [true, 0.8],
      [false, 1],
    ]);
    expect(validate(s().song)).toBe(true);

    s().toggleSolo("melody");
    expect(s().soloPart).toBe("melody");
    s().toggleSolo("melody");
    expect(s().soloPart).toBeNull();

    s().setShowOtherParts(false);
    expect(s().showOtherParts).toBe(false);
  });

  it("テンポ・キー・小節数を変える。範囲外が 1 つでもあれば何も変えない（#13）", () => {
    const store = createEditorStore();
    const s = () => store.getState();
    s().addNote({ pitch: 72, start: 1920 * 7, duration: 480 });

    expect(s().updateSettings({ tempo: 241, bars: 4 })).toBe(false);
    expect(s().updateSettings({ bars: 0 })).toBe(false);
    expect(s().updateSettings({ tempo: 90.5 })).toBe(false);
    expect([s().song.tempo, s().song.bars]).toEqual([120, 8]);

    expect(s().updateSettings({ tempo: 90, key: { tonic: "A", mode: "minor" }, bars: 4 })).toBe(true);
    expect(s().song.tempo).toBe(90);
    expect(s().song.key).toEqual({ tonic: "A", mode: "minor" });
    expect(s().song.bars).toBe(4);
    // 8 小節目の音符ははみ出すので消える
    expect(s().song.tracks[0].notes).toEqual([]);
    expect(validate(s().song)).toBe(true);
  });
});

describe("isAudible（再生 #12 で使う）", () => {
  const [melody, chord] = createInitialSong().tracks;
  it("S が無ければ、M でないパートを鳴らす", () => {
    expect(isAudible(melody, null)).toBe(true);
    expect(isAudible({ ...melody, muted: true }, null)).toBe(false);
  });
  it("S があれば、そのパートだけ鳴らす", () => {
    expect(isAudible(melody, "melody")).toBe(true);
    expect(isAudible(chord, "melody")).toBe(false);
  });
  it("M のパートは、S が押されていても鳴らさない（01 の 4.3）", () => {
    expect(isAudible({ ...melody, muted: true }, "melody")).toBe(false);
  });
});
