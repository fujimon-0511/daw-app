// S-03 を /songs/{id} で開く入口のテスト（A-21 で曲を読んで編集画面へ渡す）
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import * as songsApi from "@/lib/api/songs";
import { SongEditorScreen } from "./SongEditorScreen";

const replace = vi.fn();
const push = vi.fn();
const router = { replace, push }; // 本物と同じく、毎回同じ物を返す
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/api/songs");
// 編集画面そのものは編集の側のテストで確かめる。ここでは渡された中身だけ見る
const captured = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock("@/features/editor", () => ({
  EditorScreen: (props: { title: string; song?: { tempo: number } }) => {
    captured.props = props;
    return (
      <p>
        編集画面 {props.title} {props.song?.tempo}
      </p>
    );
  },
}));

const api = vi.mocked(songsApi);
const id = "0193f6a2-0000-7000-8000-0000000000a1";
const song = (songId: string, title: string) => ({
  id: songId,
  title,
  description: "",
  isPublic: false,
  publishedAt: null,
  revision: 1,
  createdAt: "2026-12-29T00:00:00Z",
  updatedAt: "2026-12-29T00:00:00Z",
  data: { tempo: 100 },
});

beforeEach(() => {
  replace.mockReset();
  vi.resetAllMocks();
  localStorage.clear();
});

describe("SongEditorScreen", () => {
  it("読み込み中を出し、読めたら曲名と曲データを編集画面へ渡す", async () => {
    api.getSong.mockResolvedValue({
      id,
      title: "夏の歌",
      description: "",
      isPublic: false,
      publishedAt: null,
      revision: 3,
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
      data: { tempo: 132 },
    });
    render(<SongEditorScreen id={id} />);

    expect(screen.getByRole("status")).toHaveTextContent("読み込み中");
    expect(await screen.findByText("編集画面 夏の歌 132")).toBeInTheDocument();
    expect(api.getSong).toHaveBeenCalledWith(id);
  });

  it("曲がない・人の曲（404）なら「見つかりません」とマイページへのリンク", async () => {
    api.getSong.mockRejectedValue(new ApiError(404, "SONG_NOT_FOUND"));
    render(<SongEditorScreen id={id} />);

    expect(await screen.findByText("曲が見つかりません")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "マイページへ" })).toHaveAttribute("href", "/songs");
  });

  it("そのほかの失敗は、読み込めなかった知らせと「もう一度読み込む」", async () => {
    api.getSong.mockRejectedValue(new ApiError(500, "INTERNAL"));
    render(<SongEditorScreen id={id} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("曲を読み込めませんでした");
    expect(screen.getByRole("button", { name: "もう一度読み込む" })).toBeInTheDocument();
  });

  it("ログインが切れていたら（401）、戻り先付きでログイン画面へ", async () => {
    window.history.replaceState(null, "", `/songs/${id}`);
    api.getSong.mockRejectedValue(new ApiError(401, "REFRESH_INVALID"));
    render(<SongEditorScreen id={id} />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(`/songs/${id}`)}`));
  });

  it("id が変わったら、読み込み中に戻し、前の曲名を見せない", async () => {
    const other = "0193f6a2-0000-7000-8000-0000000000b2";
    api.getSong.mockResolvedValueOnce(song(id, "前の人の曲"));
    const view = render(<SongEditorScreen id={id} />);
    expect(await screen.findByText(/前の人の曲/)).toBeInTheDocument();

    api.getSong.mockReturnValueOnce(new Promise(() => {}));
    view.rerender(<SongEditorScreen id={other} />);

    expect(screen.queryByText(/前の人の曲/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("読み込み中");
  });

  it("保存の用意（更新番号・A-22 で保存・A-21 で読み直す）を編集画面へ渡す（#64）", async () => {
    api.getSong.mockResolvedValue({ ...song(id, "夏の歌"), revision: 3 });
    api.saveSongData.mockResolvedValue({ revision: 4, updatedAt: "2026-12-29T01:00:00Z" });
    render(<SongEditorScreen id={id} />);
    await screen.findByText(/編集画面 夏の歌/);

    const persistence = captured.props?.persistence as {
      revision: number;
      save: (data: unknown, revision: number) => Promise<{ revision: number }>;
      loadLatest: () => Promise<{ song: unknown; revision: number }>;
    };
    expect(persistence.revision).toBe(3);

    await expect(persistence.save({ tempo: 90 }, 3)).resolves.toMatchObject({ revision: 4 });
    expect(api.saveSongData).toHaveBeenCalledWith(id, { tempo: 90 }, 3);

    api.getSong.mockResolvedValue({ ...song(id, "夏の歌"), revision: 7, data: { tempo: 80 } });
    await expect(persistence.loadLatest()).resolves.toEqual({ song: { tempo: 80 }, revision: 7 });
  });
});

describe("保存できていなかった変更を戻す（D-06、#118）", () => {
  it("ブラウザに残った曲データがあれば、それと残したときの番号で開き、まだ保存していない状態にする", async () => {
    localStorage.setItem(`daw:unsaved:${id}`, JSON.stringify({ data: { tempo: 77 }, revision: 2 }));
    api.getSong.mockResolvedValue({ ...song(id, "夏の歌"), revision: 3 });
    render(<SongEditorScreen id={id} />);

    expect(await screen.findByText("編集画面 夏の歌 77")).toBeInTheDocument();
    const persistence = captured.props?.persistence as { revision: number; unsaved?: boolean };
    // 残したときの番号で送る（そのあと別の画面で更新されていれば 409 → D-05 で選んでもらう）
    expect(persistence.revision).toBe(2);
    expect(persistence.unsaved).toBe(true);
  });

  it("ブラウザに何も無ければ、読み込んだ曲のまま", async () => {
    api.getSong.mockResolvedValue({ ...song(id, "夏の歌"), revision: 3 });
    render(<SongEditorScreen id={id} />);
    await screen.findByText("編集画面 夏の歌 100");
    const persistence = captured.props?.persistence as { revision: number; unsaved?: boolean };
    expect(persistence.revision).toBe(3);
    expect(persistence.unsaved).toBeFalsy();
  });

  it("退避の手段と、ログインし直し（戻り先付き）を渡す", async () => {
    api.getSong.mockResolvedValue({ ...song(id, "夏の歌"), revision: 3 });
    render(<SongEditorScreen id={id} />);
    await screen.findByText(/編集画面 夏の歌/);
    const persistence = captured.props?.persistence as {
      backup: { write: (d: unknown, r: number) => void; clear: () => void };
      relogin: () => void;
    };
    persistence.backup.write({ tempo: 60 }, 3);
    expect(JSON.parse(localStorage.getItem(`daw:unsaved:${id}`) ?? "null")).toEqual({ data: { tempo: 60 }, revision: 3 });
    persistence.backup.clear();
    expect(localStorage.getItem(`daw:unsaved:${id}`)).toBeNull();

    persistence.relogin();
    expect(push).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(`/songs/${id}`)}`);
  });
});
