// 画面の E2E 用の、API の差し替え（Playwright の route）。
// Go はまだ CI の E2E で起動していないので、ログイン中の自分の情報（A-12）と曲の API（A-19〜A-22・A-24）を
// ブラウザの中で偽物に置きかえる（本物の Go を使う通しは real-flow.spec.ts）
import type { Page } from "@playwright/test";

export const me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "user@example.com",
  displayName: "テスト",
  loginMethod: "password",
  emailVerified: true,
  termsAgreed: true,
  termsAgreedBefore: true,
  currentTermsVersion: "1.0",
  isAdmin: false,
  reauthValidUntil: null,
};

type FakeSong = {
  id: string;
  title: string;
  description: string;
  isPublic: boolean;
  publishedAt: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  data: unknown;
};

export type FakeApi = {
  songs: FakeSong[];
  /** 返す曲数の上限（既定 50） */
  maxSongs: number;
};

let counter = 0;

/** ログイン中の状態にし、曲の API を偽物にする。曲は songs に入れておく（作る・消すで増減する） */
export async function mockApi(page: Page, initial: Array<{ title: string; data?: unknown }> = []): Promise<FakeApi> {
  const api: FakeApi = { songs: [], maxSongs: 50 };
  const add = (title: string, data: unknown): FakeSong => {
    counter++;
    const now = new Date().toISOString();
    const song = {
      id: `0193f6a2-0000-7000-8000-${String(counter).padStart(12, "0")}`,
      title,
      description: "",
      isPublic: false,
      publishedAt: null,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      data,
    };
    api.songs.unshift(song);
    return song;
  };
  for (const s of initial) add(s.title, s.data ?? {});

  await page.route("**/api/v1/me", (route) => route.fulfill({ json: me }));
  // 一覧（/songs）と 1 曲（/songs/{id}）
  await page.route("**/api/v1/songs", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const body = req.postDataJSON() as { title: string; data: unknown };
      return route.fulfill({ status: 201, json: add(body.title, body.data) });
    }
    const songs = api.songs.map(({ data, ...summary }) => {
      void data; // 一覧には曲データを含めない
      return summary;
    });
    return route.fulfill({ json: { songs, maxSongs: api.maxSongs } });
  });
  await page.route("**/api/v1/songs/*", async (route) => {
    const req = route.request();
    const id = req.url().split("/").pop()!;
    const song = api.songs.find((s) => s.id === id);
    if (!song) {
      return route.fulfill({
        status: 404,
        json: { error: { code: "SONG_NOT_FOUND", message: "", requestId: "e2e" } },
      });
    }
    if (req.method() === "DELETE") {
      api.songs = api.songs.filter((s) => s.id !== id);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: song });
  });
  // 曲データの保存（A-22）。更新番号が古ければ 409 SONG_CONFLICT（details に今の番号）
  await page.route("**/api/v1/songs/*/data", async (route) => {
    const req = route.request();
    const id = req.url().split("/").at(-2)!;
    const song = api.songs.find((s) => s.id === id);
    if (!song || req.method() !== "PUT") return route.fallback();
    const body = req.postDataJSON() as { data: unknown; revision: number };
    if (body.revision !== song.revision) {
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: "SONG_CONFLICT",
            message: "",
            requestId: "e2e",
            details: [{ field: "revision", reason: String(song.revision) }],
          },
        },
      });
    }
    song.data = body.data;
    song.revision++;
    song.updatedAt = new Date().toISOString();
    return route.fulfill({ json: { revision: song.revision, updatedAt: song.updatedAt } });
  });
  return api;
}

/** 空の曲（初期データ）を 1 つ持つ状態にして、その編集画面を開く */
export async function openEditor(page: Page, data?: unknown): Promise<FakeApi> {
  const api = await mockApi(page, [{ title: "はじめての曲", data: data ?? initialSongData() }]);
  await page.goto(`/songs/${api.songs[0].id}`);
  return api;
}

/** 01 の 4.8 の初期データ */
export function initialSongData() {
  return {
    schemaVersion: 1,
    tempo: 120,
    key: { tonic: "C", mode: "major" },
    timeSignature: { numerator: 4, denominator: 4 },
    bars: 8,
    tracks: [
      { part: "melody", instrument: "lead", volume: 0.8, muted: false, notes: [] },
      { part: "chord", instrument: "pad", volume: 0.6, muted: false, notes: [] },
      { part: "bass", instrument: "bass", volume: 0.8, muted: false, notes: [] },
      { part: "drums", instrument: "drumkit", volume: 0.8, muted: false, notes: [] },
    ],
  };
}
