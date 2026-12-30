// S-02 マイページ（曲の一覧・作る・消す）のテスト（04 の 6章、06 の 4.2）
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/Toast";
import { ApiError } from "@/lib/api/client";
import * as songsApi from "@/lib/api/songs";
import { SongListScreen } from "./SongListScreen";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/songs");

const api = vi.mocked(songsApi);

/** お知らせ（トースト）は画面共通の枠の中に出る */
const renderScreen = () =>
  render(
    <ToastProvider>
      <SongListScreen />
    </ToastProvider>,
  );

function summary(id: string, title: string, isPublic = false) {
  return {
    id,
    title,
    description: "",
    isPublic,
    publishedAt: null,
    revision: 1,
    createdAt: "2026-12-16T12:05:00Z",
    updatedAt: "2026-12-16T12:05:00Z",
  };
}

const first = summary("11111111-1111-7111-8111-111111111111", "はじめての曲");
const second = summary("22222222-2222-7222-8222-222222222222", "夏の歌", true);

beforeEach(() => {
  vi.resetAllMocks();
});

describe("SongListScreen", () => {
  it("読み込み中を出し、曲の一覧と「n / 上限 曲」を出す。曲名は編集画面へのリンク", async () => {
    api.listSongs.mockResolvedValue({ songs: [first, second], maxSongs: 50 });
    renderScreen();

    expect(screen.getByRole("status")).toHaveTextContent("読み込み中");
    expect(await screen.findByText("2 / 50 曲")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "はじめての曲" })).toHaveAttribute("href", `/songs/${first.id}`);
    const row = screen.getByRole("row", { name: /夏の歌/ });
    expect(within(row).getByText("公開")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /はじめての曲/ })).getByText("非公開")).toBeInTheDocument();
  });

  it("曲が 1 つもないときは「まだ曲がありません」と最初の曲を作るボタン", async () => {
    api.listSongs.mockResolvedValue({ songs: [], maxSongs: 50 });
    renderScreen();

    expect(await screen.findByText("まだ曲がありません")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "＋ 最初の曲を作る" })).toBeEnabled();
  });

  it("上限に達していたら、知らせを出して作るボタンを押せなくする", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 1 });
    renderScreen();

    expect(await screen.findByText(/曲数の上限（1曲）に達しています/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "＋ 新しい曲を作る" })).toBeDisabled();
  });

  it("読み込みに失敗したら、エラーと「もう一度読み込む」を出す", async () => {
    api.listSongs.mockRejectedValueOnce(new ApiError(500, "INTERNAL", "req-1"));
    api.listSongs.mockResolvedValueOnce({ songs: [first], maxSongs: 50 });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent("曲の一覧を読み込めませんでした");
    await userEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    expect(await screen.findByText("1 / 50 曲")).toBeInTheDocument();
  });

  it("曲を作る：曲名を入れて作ると、初期データで作って /songs/{id} へ移る", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 50 });
    api.createSong.mockResolvedValue({ ...summary("33333333-3333-7333-8333-333333333333", "新曲"), data: {} });
    renderScreen();
    await userEvent.click(await screen.findByRole("button", { name: "＋ 新しい曲を作る" }));

    const dialog = screen.getByRole("dialog", { name: "新しい曲を作る" });
    const create = within(dialog).getByRole("button", { name: "作る" });
    expect(create).toBeDisabled(); // 曲名が空のうちは作れない
    await userEvent.type(within(dialog).getByRole("textbox", { name: "曲名" }), "  新曲  ");
    await userEvent.click(create);

    await waitFor(() => expect(push).toHaveBeenCalledWith("/songs/33333333-3333-7333-8333-333333333333"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); // 戻ってきたとき開いたままにならない
    const [title, data] = api.createSong.mock.calls[0];
    expect(title).toBe("新曲");
    expect(data).toMatchObject({ schemaVersion: 1, tempo: 120, bars: 8 });
  });

  it("曲を作るのに失敗したら、ダイアログの中にエラーを出す（SONG_LIMIT_EXCEEDED は上限の案内）", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 50 });
    api.createSong.mockRejectedValue(new ApiError(400, "SONG_LIMIT_EXCEEDED"));
    renderScreen();
    await userEvent.click(await screen.findByRole("button", { name: "＋ 新しい曲を作る" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "曲名" }), "新曲");
    await userEvent.click(within(dialog).getByRole("button", { name: "作る" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("曲数の上限");
    expect(push).not.toHaveBeenCalled();
  });

  it("曲を消す：「…」→ 削除 → 確認。やめると何も消えず、消すと一覧から消えてお知らせが出る", async () => {
    api.listSongs.mockResolvedValue({ songs: [first, second], maxSongs: 50 });
    api.deleteSong.mockResolvedValue(undefined);
    renderScreen();
    await screen.findByText("2 / 50 曲");

    const menu = () => within(screen.getByRole("row", { name: /夏の歌/ })).getByRole("button", { name: "夏の歌 のメニュー" });
    await userEvent.click(menu());
    await userEvent.click(screen.getByRole("menuitem", { name: "削除" }));
    let dialog = screen.getByRole("dialog", { name: "曲を削除しますか？" });
    expect(dialog).toHaveTextContent("夏の歌");
    expect(dialog).toHaveTextContent("元に戻せません");

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    expect(api.deleteSong).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "夏の歌" })).toBeInTheDocument();

    await userEvent.click(menu());
    await userEvent.click(screen.getByRole("menuitem", { name: "削除" }));
    dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "削除する" }));

    await waitFor(() => expect(screen.queryByRole("link", { name: "夏の歌" })).not.toBeInTheDocument());
    expect(api.deleteSong).toHaveBeenCalledWith(second.id);
    expect(screen.getByText("1 / 50 曲")).toBeInTheDocument();
    // お知らせは画面共通のトーストで出す（× で消せる）
    expect(screen.getByRole("status")).toHaveTextContent("「夏の歌」を削除しました");
    expect(screen.getByRole("button", { name: "お知らせを閉じる" })).toBeInTheDocument();
  });

  it("削除に失敗したら、ダイアログの中にエラーを出して曲は残す", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 50 });
    api.deleteSong.mockRejectedValue(new ApiError(500, "INTERNAL"));
    renderScreen();
    await screen.findByText("1 / 50 曲");
    await userEvent.click(screen.getByRole("button", { name: "はじめての曲 のメニュー" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "削除" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("削除できませんでした");
    expect(screen.getByRole("link", { name: "はじめての曲" })).toBeInTheDocument();
  });

  it("消そうとした曲がすでに無かったとき（404）は、消えたものとして扱う", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 50 });
    api.deleteSong.mockRejectedValue(new ApiError(404, "SONG_NOT_FOUND"));
    renderScreen();
    await screen.findByText("1 / 50 曲");
    await userEvent.click(screen.getByRole("button", { name: "はじめての曲 のメニュー" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "削除" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "削除する" }));

    await waitFor(() => expect(screen.queryByRole("link", { name: "はじめての曲" })).not.toBeInTheDocument());
  });

  it("D-01 でキーとテンポも選べる。選んだ値で曲を作る", async () => {
    api.listSongs.mockResolvedValue({ songs: [first], maxSongs: 50 });
    api.createSong.mockResolvedValue({ ...summary("33333333-3333-7333-8333-333333333333", "新曲"), data: {} });
    renderScreen();
    await userEvent.click(await screen.findByRole("button", { name: "＋ 新しい曲を作る" }));
    const dialog = screen.getByRole("dialog", { name: "新しい曲を作る" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "曲名" }), "新曲");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "キーの主音" }), "A");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "メジャー・マイナー" }), "minor");
    const tempo = within(dialog).getByRole("spinbutton", { name: "テンポ" });
    await userEvent.clear(tempo);
    await userEvent.type(tempo, "300");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("テンポは 40〜240");
    expect(within(dialog).getByRole("button", { name: "作る" })).toBeDisabled();
    await userEvent.clear(tempo);
    await userEvent.type(tempo, "90");
    await userEvent.click(within(dialog).getByRole("button", { name: "作る" }));

    await waitFor(() => expect(api.createSong).toHaveBeenCalled());
    const [, data] = api.createSong.mock.calls[0];
    expect(data).toMatchObject({ tempo: 90, key: { tonic: "A", mode: "minor" }, bars: 8 });
  });

  it("「…」メニュー：開くと最初の項目に移る。Esc で閉じて「…」に戻る。外側を押しても閉じる", async () => {
    api.listSongs.mockResolvedValue({ songs: [first, second], maxSongs: 50 });
    renderScreen();
    await screen.findByText("2 / 50 曲");
    const button = screen.getByRole("button", { name: "夏の歌 のメニュー" });

    await userEvent.click(button);
    expect(screen.getByRole("menuitem", { name: "削除" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "削除" })).toHaveFocus(); // 項目が 1 つなら、そのまま
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    await userEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("heading", { name: "マイページ" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
