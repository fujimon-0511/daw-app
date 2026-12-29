"use client";
// S-03 を /songs/{id} で開く入口。曲を読んで（A-21）編集画面へ渡す。
// 自分の曲でない・無い曲は、どちらも 404（あることを教えない。14 の 8.2）。保存は #64・#65
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EditorScreen } from "@/features/editor";
import { ApiError } from "@/lib/api/client";
import { getSong, type Song as ApiSong } from "@/lib/api/songs";
import type { Song } from "@/lib/song";

type State =
  | { status: "loading" }
  | { status: "ready"; song: ApiSong }
  | { status: "notFound" }
  | { status: "error" };

export function SongEditorScreen({ id }: { id: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  const load = useCallback(() => {
    let cancelled = false;
    getSong(id)
      .then((song) => !cancelled && setState({ status: "ready", song }))
      .catch((err: unknown) => {
        if (cancelled) return;
        setState(err instanceof ApiError && err.status === 404 ? { status: "notFound" } : { status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => load(), [load]);
  const reload = () => {
    setState({ status: "loading" });
    load();
  };

  switch (state.status) {
    case "loading":
      return (
        <p role="status" className="p-8 text-zinc-600">
          読み込み中…
        </p>
      );
    case "notFound":
      return (
        <main className="mx-auto max-w-3xl p-8">
          <h1 className="text-xl font-bold">曲が見つかりません</h1>
          <p className="mt-4">
            <Link href="/songs" className="text-blue-700 underline">
              マイページへ
            </Link>
          </p>
        </main>
      );
    case "error":
      return (
        <main className="mx-auto max-w-3xl p-8">
          <p role="alert">曲を読み込めませんでした。</p>
          <button type="button" onClick={reload} className="mt-4 rounded border border-zinc-300 px-3 py-1.5 text-sm">
            もう一度読み込む
          </button>
        </main>
      );
    case "ready":
      // 曲データの形は Go が V-01〜V-09 で確かめて保存したもの
      return <EditorScreen title={state.song.title} song={state.song.data as unknown as Song} />;
  }
}
