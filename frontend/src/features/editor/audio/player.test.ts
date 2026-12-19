import { describe, expect, it, vi } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import { createPlayer } from "./player";
import { createToneForTest } from "./toneForTest";

function song(): Song {
  const s = structuredClone(createInitialSong());
  s.bars = 2;
  s.tempo = 90;
  s.tracks[0].notes = [{ id: "n_mel00001", pitch: 72, start: 480, duration: 480, velocity: 100 }];
  s.tracks[3].notes = [{ id: "n_drm00001", pitch: 36, start: 0, duration: 120, velocity: 100 }];
  return s;
}

describe("createPlayer（Tone は偽物）", () => {
  it("Transport を tick（PPQ 480）とテンポで動かし、音符を tick の位置に入れる", () => {
    const { T, transport, events } = createToneForTest();
    createPlayer(T, { song: song(), soloPart: null, loop: true }, () => {});
    expect(transport.PPQ).toBe(480);
    expect(transport.bpm.value).toBe(90);
    expect(events.map((e) => e.at)).toEqual(["0i", "480i"]);
  });

  it("ループは曲の頭から終わりまで。ループしないときは終わりで止めて知らせる", () => {
    const { T, transport, events } = createToneForTest();
    const onEnd = vi.fn();
    const player = createPlayer(T, { song: song(), soloPart: null, loop: true }, onEnd);
    expect(transport.loop).toBe(true);
    expect([transport.loopStart, transport.loopEnd]).toEqual(["0i", "3840i"]);

    player.update({ song: song(), soloPart: null, loop: false });
    expect(transport.loop).toBe(false);
    const end = events.find((e) => e.at === "3840i")!;
    player.play();
    transport.ticks = 3840;
    end.callback(0);
    expect(transport.state).toBe("stopped");
    expect(transport.ticks).toBe(0);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("M・S を変えると予定を入れ直す（鳴らさないパートは入れない）", () => {
    const { T, events } = createToneForTest();
    const player = createPlayer(T, { song: song(), soloPart: null, loop: true }, () => {});
    player.update({ song: song(), soloPart: "drums", loop: true });
    expect(events.map((e) => e.at)).toEqual(["0i"]);
    const muted = song();
    muted.tracks[3].muted = true;
    player.update({ song: muted, soloPart: null, loop: true });
    expect(events.map((e) => e.at)).toEqual(["480i"]);
  });

  it("鳴らす長さは、その時のテンポで秒に直す", () => {
    const { T, events } = createToneForTest();
    createPlayer(T, { song: song(), soloPart: "melody", loop: true }, () => {});
    // 予定の中身を呼ぶと音色の triggerAttackRelease が呼ばれる。長さ 480 tick はテンポ 90 で 2/3 秒
    const spy = vi.spyOn(T.Synth.prototype, "triggerAttackRelease");
    events[0].callback(1.5);
    expect(spy).toHaveBeenCalledWith(expect.any(Number), 60 / 90, 1.5, 100 / 127);
  });

  it("一時停止・停止", () => {
    const { T, transport } = createToneForTest();
    const player = createPlayer(T, { song: song(), soloPart: null, loop: true }, () => {});
    player.play();
    expect(transport.state).toBe("started");
    transport.ticks = 960;
    player.pause();
    expect(transport.state).toBe("paused");
    expect(player.positionTicks()).toBe(960);
    player.stop();
    expect(player.positionTicks()).toBe(0);
  });
});

describe("再生中に小節数を減らしたとき（#13）", () => {
  const shorter = () => ({ ...song(), bars: 1 });

  it("ループしないなら、位置が新しい終わりより後ろになったら止めて頭に戻し、知らせる", () => {
    const { T, transport } = createToneForTest();
    const onEnd = vi.fn();
    const player = createPlayer(T, { song: song(), soloPart: null, loop: false }, onEnd);
    player.play();
    transport.ticks = 2400;
    player.update({ song: shorter(), soloPart: null, loop: false });
    expect(transport.state).toBe("stopped");
    expect(transport.ticks).toBe(0);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("ループなら頭に戻して鳴らし続ける。新しい終わりより前なら何もしない", () => {
    const { T, transport } = createToneForTest();
    const onEnd = vi.fn();
    const player = createPlayer(T, { song: song(), soloPart: null, loop: true }, onEnd);
    player.play();
    transport.ticks = 960;
    player.update({ song: shorter(), soloPart: null, loop: true });
    expect([transport.state, transport.ticks]).toEqual(["started", 960]);
    transport.ticks = 2400;
    player.update({ song: shorter(), soloPart: null, loop: true });
    expect([transport.state, transport.ticks]).toEqual(["started", 0]);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
