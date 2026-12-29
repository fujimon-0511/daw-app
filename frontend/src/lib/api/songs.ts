// 曲の API（A-19〜A-21・A-24）の呼び出し口。保存（A-22）・曲名の変更（A-23）は #64 で足す
import type { components } from "./schema";
import { api } from "./client";

export type SongSummary = components["schemas"]["SongSummary"];
export type Song = components["schemas"]["Song"];
export type SongList = components["schemas"]["SongList"];

/** A-19 自分の曲の一覧（更新が新しい順）と、曲数の上限 */
export function listSongs(): Promise<SongList> {
  return api.request<SongList>("/songs");
}

/** A-20 曲を作る（曲名・最初の曲データ） */
export function createSong(title: string, data: Record<string, unknown>): Promise<Song> {
  return api.request<Song>("/songs", { method: "POST", body: { title, data } });
}

/** A-21 曲を 1 つ読む（曲データ・更新番号を含む） */
export function getSong(id: string): Promise<Song> {
  return api.request<Song>(`/songs/${encodeURIComponent(id)}`);
}

/** A-24 曲を消す */
export function deleteSong(id: string): Promise<void> {
  return api.request<void>(`/songs/${encodeURIComponent(id)}`, { method: "DELETE" });
}
