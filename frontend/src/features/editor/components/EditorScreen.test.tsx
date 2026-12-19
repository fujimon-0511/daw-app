import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorScreen } from "./EditorScreen";

/** window.matchMedia を、指定した幅の画面として差しかえる */
function setWidth(initial: number) {
  let width = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width: (\d+)px/.exec(query)?.[1]);
    return {
      get matches() {
        return width >= min;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
  });
  return (next: number) => {
    width = next;
    act(() => listeners.forEach((fn) => fn()));
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EditorScreen", () => {
  it("1280px では ヘッダー・ツールバー・パート一覧・ピアノロールの場所を出す（06 の 5.1）", () => {
    setWidth(1280);
    render(<EditorScreen title="はじめての曲" />);

    expect(screen.getByRole("heading", { name: "はじめての曲" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← マイページ" })).toBeInTheDocument();

    const toolbar = screen.getByRole("toolbar", { name: "編集の道具" });
    expect(within(toolbar).getByRole("spinbutton", { name: "テンポ" })).toHaveValue(120);
    expect(within(toolbar).getByRole("combobox", { name: "キーの主音" })).toHaveValue("C");
    expect(within(toolbar).getByRole("combobox", { name: "メジャー・マイナー" })).toHaveValue("major");
    expect(within(toolbar).getByText("4/4・8小節")).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "✎ 書く" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const parts = within(screen.getByRole("complementary", { name: "パート一覧" })).getAllByRole(
      "listitem",
    );
    expect(parts.map((p) => p.textContent)).toEqual([
      expect.stringContaining("メロディ"),
      expect.stringContaining("コード"),
      expect.stringContaining("ベース"),
      expect.stringContaining("ドラム"),
    ]);
    expect(parts[0]).toHaveAttribute("aria-current", "true");

    expect(screen.getByRole("main", { name: "ピアノロール" })).toBeInTheDocument();
    expect(screen.queryByText("編集はパソコンで行ってください")).not.toBeInTheDocument();
  });

  it("ピアノロールは曲の長さ（8 小節）とメロディの音域（37 行）の分だけスクロールできる（#8）", () => {
    setWidth(1280);
    render(<EditorScreen title="はじめての曲" />);

    const scroller = screen.getByTestId("piano-roll-scroll");
    expect(scroller.firstElementChild).toHaveStyle({ width: `${44 + 8 * 170}px`, height: `${20 + 37 * 26}px` });
    expect(within(screen.getByRole("main", { name: "ピアノロール" })).getByTestId("piano-roll-scroll")).toBe(
      scroller,
    );
  });

  it("1024px 未満では「編集はパソコンで」を出し、ピアノロールは出さない（06 の 6.3）", () => {
    setWidth(1023);
    render(<EditorScreen title="はじめての曲" />);

    expect(screen.getByText("編集はパソコンで行ってください")).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("main", { name: "ピアノロール" })).not.toBeInTheDocument();
  });

  it("窓の幅を変えると、読み込み直さずに切りかわる", () => {
    const resize = setWidth(800);
    render(<EditorScreen title="はじめての曲" />);
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();

    resize(1024);
    expect(screen.getByRole("toolbar")).toBeInTheDocument();

    resize(1000);
    expect(screen.getByText("編集はパソコンで行ってください")).toBeInTheDocument();
  });

  it("パート一覧でパートを切りかえ、M・S・音量・薄く表示を操作できる（#11）", () => {
    setWidth(1280);
    render(<EditorScreen title="はじめての曲" />);
    const list = within(screen.getByRole("complementary", { name: "パート一覧" }));
    const parts = list.getAllByRole("listitem");

    fireEvent.click(list.getByRole("button", { name: "ドラム" }));
    expect(parts[3]).toHaveAttribute("aria-current", "true");
    expect(parts[0]).not.toHaveAttribute("aria-current");

    const mute = list.getByRole("button", { name: "ベースを消音" });
    fireEvent.click(mute);
    expect(mute).toHaveAttribute("aria-pressed", "true");

    const solo = list.getByRole("button", { name: "コードだけ鳴らす" });
    fireEvent.click(solo);
    expect(solo).toHaveAttribute("aria-pressed", "true");

    const volume = list.getByRole("slider", { name: "メロディの音量" });
    expect(volume).toHaveValue("80");
    fireEvent.change(volume, { target: { value: "35" } });
    expect(volume).toHaveValue("35");

    const others = list.getByRole("checkbox", { name: "他のパートを薄く表示" });
    fireEvent.click(others);
    expect(others).not.toBeChecked();
  });
});
