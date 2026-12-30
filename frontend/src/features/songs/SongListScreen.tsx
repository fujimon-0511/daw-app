"use client";
// S-02 マイページ（06 の 4.2）：自分の曲の一覧・作る（D-01）・消す（D-02）。
// 公開設定（D-03）・テンプレートで作る・並べかえは後で足す
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { dangerButton, dialogButton, Modal, primaryButton } from "@/components/Modal";
import { KeySelects, parseTempo } from "@/components/songSettingsFields";
import { useToast } from "@/components/Toast";
import { ApiError } from "@/lib/api/client";
import { createSong, deleteSong, listSongs, type SongList, type SongSummary } from "@/lib/api/songs";
import { createInitialSong, isValidTempo, TEMPO_RANGE, type SongKey } from "@/lib/song";
import { formatUpdatedAt } from "./formatDate";

type State = { status: "loading" } | { status: "ready"; list: SongList } | { status: "error" };

const TITLE_MAX = 50;
const mainButton = "rounded border border-blue-700 bg-blue-600 px-3 py-1.5 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50";

export function SongListScreen() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SongSummary | null>(null);
  const toast = useToast();

  // 画面に戻ってきたとき（Next.js は離れた画面の状態を残す）も、この処理がもう一度動いて最新にする
  const load = useCallback(() => {
    let cancelled = false;
    listSongs()
      .then((list) => !cancelled && setState({ status: "ready", list }))
      .catch(() => !cancelled && setState({ status: "error" }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => load(), [load]);
  const reload = () => {
    setState({ status: "loading" });
    load();
  };

  if (state.status === "loading") {
    return (
      <p role="status" className="p-8 text-zinc-600">
        読み込み中…
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <main className="mx-auto max-w-5xl p-8">
        <p role="alert">曲の一覧を読み込めませんでした。</p>
        <button type="button" onClick={reload} className={`${dialogButton} mt-4`}>
          もう一度読み込む
        </button>
      </main>
    );
  }

  const { songs, maxSongs } = state.list;
  const full = songs.length >= maxSongs;
  const removeFromList = (id: string) =>
    setState({
      status: "ready",
      list: { ...state.list, songs: songs.filter((s) => s.id !== id) },
    });

  return (
    <main className="mx-auto max-w-[1120px] p-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">マイページ</h1>
          <p className="mt-1 text-sm text-zinc-600">
            {songs.length} / {maxSongs} 曲
          </p>
        </div>
        {songs.length > 0 && (
          <button type="button" className={mainButton} disabled={full} onClick={() => setCreating(true)}>
            ＋ 新しい曲を作る
          </button>
        )}
      </div>

      {full && (
        <p className="mt-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
          曲数の上限（{maxSongs}曲）に達しています。不要な曲を消すと作れます。
        </p>
      )}

      {songs.length === 0 ? (
        <div className="mt-12 text-center">
          <p className="text-lg">まだ曲がありません</p>
          <button type="button" className={`${mainButton} mt-4`} onClick={() => setCreating(true)}>
            ＋ 最初の曲を作る
          </button>
        </div>
      ) : (
        <table className="mt-4 w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-300 text-zinc-600">
              <th className="py-2 font-normal">曲名</th>
              <th className="py-2 font-normal">公開</th>
              <th className="py-2 font-normal">最終更新</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {songs.map((song) => (
              <SongRow key={song.id} song={song} onDelete={() => setDeleting(song)} />
            ))}
          </tbody>
        </table>
      )}

      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {deleting && (
        <DeleteDialog
          song={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            removeFromList(deleting.id);
            toast(`「${deleting.title}」を削除しました`);
            setDeleting(null);
          }}
        />
      )}
    </main>
  );
}

function SongRow({ song, onDelete }: { song: SongSummary; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // 開いたら最初の項目に移る。外側を押したら閉じる
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Esc で閉じて「…」に戻る。Tab で外へ移るときも閉じる。上下の矢印で項目を移る（端まで行ったら反対の端へ）
  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      setOpen(false);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <tr className="border-b border-zinc-200">
      <td className="py-2">
        <Link href={`/songs/${song.id}`} className="text-blue-700 underline">
          {song.title}
        </Link>
      </td>
      <td className="py-2">{song.isPublic ? "公開" : "非公開"}</td>
      <td className="py-2">{formatUpdatedAt(song.updatedAt)}</td>
      <td className="relative py-2 text-right">
        <Link href={`/songs/${song.id}`} className={`${dialogButton} mr-2 inline-block`}>
          編集
        </Link>
        {/* 削除は「…」の中に入れ、編集ボタンから離す（押し間違いを防ぐ。06 の 4.2） */}
        <button
          ref={button}
          type="button"
          className={dialogButton}
          aria-label={`${song.title} のメニュー`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          …
        </button>
        {open && (
          <div
            ref={menu}
            role="menu"
            aria-label={`${song.title} の操作`}
            onKeyDown={onMenuKeyDown}
            className="absolute right-0 z-10 mt-1 rounded border border-zinc-300 bg-white py-1 shadow"
          >
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="block w-full px-4 py-1.5 text-left text-red-700"
              onClick={() => {
                setOpen(false);
                onDelete();
              }}
            >
              削除
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

/** D-01 新しい曲を作る（曲名・キー・テンポ。そのほかは 01 の 4.8 の初期データ） */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [key, setKey] = useState<SongKey>(() => createInitialSong().key);
  const [tempoText, setTempoText] = useState(() => String(createInitialSong().tempo));
  const tempo = parseTempo(tempoText);
  const tempoOk = tempo !== null && isValidTempo(tempo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = title.trim();

  const submit = async () => {
    if (!trimmed || busy || !tempoOk) return;
    setBusy(true);
    setError("");
    try {
      const data = { ...createInitialSong(), key, tempo };
      const song = await createSong(trimmed, data as unknown as Record<string, unknown>);
      // Next.js は離れた画面の状態を残すので、戻ってきたときにダイアログが開いたままにならないよう、先に閉じる
      onClose();
      router.push(`/songs/${song.id}`);
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof ApiError && err.code === "SONG_LIMIT_EXCEEDED"
          ? "曲数の上限に達しています。不要な曲を消してください。"
          : "曲を作れませんでした。もう一度試してください。",
      );
    }
  };

  return (
    <Modal
      title="新しい曲を作る"
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={dialogButton} onClick={onClose}>
            やめる
          </button>
          <button type="button" className={primaryButton} disabled={!trimmed || busy || !tempoOk} onClick={submit}>
            作る
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="block text-sm">
          曲名（{TITLE_MAX} 文字まで）
          <input
            type="text"
            aria-label="曲名"
            maxLength={TITLE_MAX}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 block w-full rounded border border-zinc-300 px-2 py-1"
          />
        </label>
        <div className="mt-3 flex items-center gap-2 text-sm">
          <span>キー</span>
          <KeySelects {...key} className="rounded border border-zinc-300 px-1 py-1" onChange={setKey} />
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          テンポ
          <input
            type="number"
            aria-label="テンポ"
            inputMode="numeric"
            min={TEMPO_RANGE.min}
            max={TEMPO_RANGE.max}
            step={1}
            value={tempoText}
            aria-invalid={!tempoOk}
            onChange={(e) => setTempoText(e.target.value)}
            className="w-20 rounded border border-zinc-300 px-2 py-1"
          />
          BPM
        </label>
        {!tempoOk && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            テンポは {TEMPO_RANGE.min}〜{TEMPO_RANGE.max} の整数で入れてください
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

/** D-02 曲の削除の確認 */
function DeleteDialog({
  song,
  onClose,
  onDeleted,
}: {
  song: SongSummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await deleteSong(song.id);
      onDeleted();
    } catch (err) {
      // すでに無い（404）なら、消えたのと同じ
      if (err instanceof ApiError && err.status === 404) {
        onDeleted();
        return;
      }
      setBusy(false);
      setError("削除できませんでした。もう一度試してください。");
    }
  };

  return (
    <Modal
      title="曲を削除しますか？"
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={dialogButton} onClick={onClose}>
            やめる
          </button>
          <button type="button" className={dangerButton} disabled={busy} onClick={submit}>
            削除する
          </button>
        </>
      }
    >
      <p className="text-sm">「{song.title}」を削除します。元に戻せません。</p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </Modal>
  );
}
