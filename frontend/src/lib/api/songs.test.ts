// 曲の API（A-19〜A-21・A-24）の呼び出し口のテスト
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSong, deleteSong, getSong, listSongs, saveSongData } from "./songs";

const summary = {
  id: "0193f6a2-0000-7000-8000-0000000000a1",
  title: "夏の歌",
  description: "",
  isPublic: false,
  publishedAt: null,
  revision: 1,
  createdAt: "2026-12-29T00:00:00Z",
  updatedAt: "2026-12-29T00:00:00Z",
};

function stubFetch(res: Response) {
  const fn = vi.fn().mockResolvedValue(res);
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("曲の API", () => {
  it("id は URL 用に変換して使う", async () => {
    const fetch = stubFetch(Response.json({ ...summary, data: {} }));
    await getSong("a/b?c");
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/songs/a%2Fb%3Fc");
  });

  it("listSongs は GET /api/v1/songs を呼ぶ", async () => {
    const fetch = stubFetch(Response.json({ songs: [summary], maxSongs: 50 }));

    await expect(listSongs()).resolves.toEqual({ songs: [summary], maxSongs: 50 });

    expect(fetch.mock.calls[0][0]).toBe("/api/v1/songs");
    expect(fetch.mock.calls[0][1].method).toBe("GET");
  });

  it("createSong は曲名と最初の曲データを POST する", async () => {
    const fetch = stubFetch(Response.json({ ...summary, data: {} }, { status: 201 }));

    const song = await createSong("夏の歌", { schemaVersion: 1 });

    expect(song.id).toBe(summary.id);
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/songs");
    expect(fetch.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ title: "夏の歌", data: { schemaVersion: 1 } });
  });

  it("getSong は GET /api/v1/songs/{id}、deleteSong は DELETE（204 は中身なし）", async () => {
    const fetch = stubFetch(Response.json({ ...summary, data: {} }));
    await getSong(summary.id);
    expect(fetch.mock.calls[0][0]).toBe(`/api/v1/songs/${summary.id}`);

    const del = stubFetch(new Response(null, { status: 204 }));
    await expect(deleteSong(summary.id)).resolves.toBeUndefined();
    expect(del.mock.calls[0][0]).toBe(`/api/v1/songs/${summary.id}`);
    expect(del.mock.calls[0][1].method).toBe("DELETE");
  });

  it("saveSongData は曲データと更新番号を PUT /api/v1/songs/{id}/data に送る（A-22）", async () => {
    const fetch = stubFetch(Response.json({ revision: 4, updatedAt: "2026-12-29T01:00:00Z" }));

    await expect(saveSongData(summary.id, { schemaVersion: 1 }, 3)).resolves.toEqual({
      revision: 4,
      updatedAt: "2026-12-29T01:00:00Z",
    });

    expect(fetch.mock.calls[0][0]).toBe(`/api/v1/songs/${summary.id}/data`);
    expect(fetch.mock.calls[0][1].method).toBe("PUT");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ data: { schemaVersion: 1 }, revision: 3 });
  });
});
