import { describe, expect, it, vi } from "vitest";
import { unlockAudio, type UnlockableContext } from "./unlock";

/** AudioContext の偽物。state を変えて「止まっている」「動いている」を作る */
function fakeContext(state: AudioContextState, resumeFails = false) {
  const source = { buffer: null as unknown, connect: vi.fn(), start: vi.fn() };
  const ctx = {
    state,
    sampleRate: 44100,
    destination: {},
    createBuffer: vi.fn(() => ({})),
    createBufferSource: vi.fn(() => source),
    resume: vi.fn(() => (resumeFails ? Promise.reject(new Error("not allowed")) : Promise.resolve())),
  };
  return { ctx: ctx as unknown as UnlockableContext & typeof ctx, source };
}

describe("unlockAudio（#73 Safari の 1 回目に音が出ない）", () => {
  it("止まっている音の出口を、操作の中ですぐ（await せずに）動かし、無音を 1 つ鳴らす", () => {
    const { ctx, source } = fakeContext("suspended");

    unlockAudio(ctx);

    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.createBuffer).toHaveBeenCalledWith(1, 1, 44100);
    expect(source.connect).toHaveBeenCalledWith(ctx.destination);
    expect(source.start).toHaveBeenCalledWith(0);
  });

  it("Safari の interrupted（ほかのアプリに音を取られた）でも動かし直す", () => {
    const { ctx } = fakeContext("interrupted" as AudioContextState);

    unlockAudio(ctx);

    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });

  it("もう動いていれば何もしない", () => {
    const { ctx } = fakeContext("running");

    unlockAudio(ctx);

    expect(ctx.resume).not.toHaveBeenCalled();
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
  });

  it("ブラウザが許さなくても、エラーで止まらない", async () => {
    const { ctx } = fakeContext("suspended", true);

    expect(() => unlockAudio(ctx)).not.toThrow();
    await Promise.resolve();
  });
});
