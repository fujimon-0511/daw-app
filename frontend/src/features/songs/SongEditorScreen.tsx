"use client";
// S-03 を /songs/{id} で開く入口。曲を読んで（A-21）編集画面へ渡す。
// 自分の曲でない・無い曲は、どちらも 404（あることを教えない。14 の 8.2）。保存（A-22）の手段も渡す（#64・#65）
// ブラウザに保存できていない変更が残っていれば、それで開いて保存を続ける（D-06、#118）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { EditorScreen, type SongPersistence } from "@/features/editor";
import { clearBackup, readBackup, writeBackup } from "@/lib/unsavedSong";
import { ApiError } from "@/lib/api/client";
import { getSong, saveSongData, type Song as ApiSong } from "@/lib/api/songs";
import type { Song } from "@/lib/song";

// どの曲 id の結果かを一緒に持つ。id が変わったら、前の結果は使わず読み込み中として扱う
// （前の曲名が一瞬見えるのを防ぐ）
type State =
  | { id: string; status: "loading" }
  | { id: string; status: "ready"; song: ApiSong; unsaved: boolean }
  | { id: string; status: "notFound" }
  | { id: string; status: "error" };

export function SongEditorScreen({ id }: { id: string }) {
  const router = useRouter();
  const [saved, setState] = useState<State>({ id, status: "loading" });
  const state: State = saved.id === id ? saved : { id, status: "loading" };

  const load = useCallback(() => {
    let cancelled = false;
    getSong(id)
      .then((song) => {
        if (cancelled) return;
        // 残したときの番号で送る（そのあと別の画面で更新されていれば 409 → D-05 で選んでもらう）
        const backup = readBackup(id);
        setState(
          backup
            ? { id, status: "ready", song: { ...song, data: backup.data as ApiSong["data"], revision: backup.revision }, unsaved: true }
            : { id, status: "ready", song, unsaved: false },
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
          return;
        }
        setState({ id, status: err instanceof ApiError && err.status === 404 ? "notFound" : "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [id, router]);

  useEffect(() => load(), [load]);
  const reload = () => {
    setState({ id, status: "loading" });
    load();
  };

  switch (state.status) {
    case "loading":
      return (
        <p role="status" className="p-8 text-ink-sub">
          読み込み中…
        </p>
      );
    case "notFound":
      return (
        <main className="mx-auto max-w-3xl p-8">
          <h1 className="text-2xl font-bold">曲が見つかりません</h1>
          <p className="mt-4">
            <Link href="/songs" className="text-link underline">
              マイページへ
            </Link>
          </p>
        </main>
      );
    case "error":
      return (
        <main className="mx-auto max-w-3xl p-8">
          <p role="alert">曲を読み込めませんでした。</p>
          <button type="button" onClick={reload} className="mt-4 rounded-lg border border-control bg-surface px-3 py-2 text-sm font-semibold hover:bg-hover">
            もう一度読み込む
          </button>
        </main>
      );
    case "ready":
      // 曲データの形は Go が V-01〜V-09 で確かめて保存したもの。key で、曲が変わったら編集画面の状態を作り直す
      return (
        <EditorScreen
          key={state.song.id}
          title={state.song.title}
          song={state.song.data as unknown as Song}
          persistence={persistenceFor(state.song, state.unsaved, () =>
            router.push(`/login?next=${encodeURIComponent(`/songs/${state.song.id}`)}`),
          )}
        />
      );
  }
}

/** 曲を保存する手段（A-22 で保存、A-21 で読み込み直す） */
function persistenceFor(song: ApiSong, unsaved: boolean, relogin: () => void): SongPersistence {
  return {
    revision: song.revision,
    unsaved,
    relogin,
    backup: {
      write: (data, revision) => writeBackup(song.id, data, revision),
      clear: () => clearBackup(song.id),
    },
    save: (data, revision) => saveSongData(song.id, data as unknown as Record<string, unknown>, revision),
    loadLatest: async () => {
      const latest = await getSong(song.id);
      return { song: latest.data as unknown as Song, revision: latest.revision };
    },
  };
}
