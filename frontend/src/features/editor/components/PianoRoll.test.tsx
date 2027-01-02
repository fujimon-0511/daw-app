import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KEYBOARD_WIDTH, ROW_HEIGHT, RULER_HEIGHT } from "../lib/pianoRollLayout";
import { EditorStoreProvider, useEditorStore } from "../store/EditorStoreProvider";
import { EditorToolbar } from "./EditorToolbar";
import { PianoRoll } from "./PianoRoll";

/** メロディの音符の数を書き出す（ストアの中身を確かめるため） */
function MelodyCount() {
  const count = useEditorStore((s) => s.song.tracks.find((t) => t.part === "melody")!.notes.length);
  return <output aria-label="メロディの音符">{count}</output>;
}

function renderRoll() {
  render(
    <EditorStoreProvider>
      <EditorToolbar />
      <PianoRoll />
      <MelodyCount />
    </EditorStoreProvider>,
  );
  // jsdom は大きさを持たないので、見えている所を 800×600 にする（スクロールバーより内側）
  const scroller = screen.getByTestId("piano-roll-scroll");
  Object.defineProperty(scroller, "clientWidth", { value: 800 });
  Object.defineProperty(scroller, "clientHeight", { value: 600 });
  return {
    scroller,
    count: () => screen.getByRole("status", { name: "メロディの音符" }).textContent,
  };
}

// jsdom では箱の位置が 0,0 なので、clientX・clientY がそのままピアノロールの中の座標になる
const cell = { clientX: KEYBOARD_WIDTH + 10, clientY: RULER_HEIGHT + ROW_HEIGHT * 3 + 5 };

describe("PianoRoll の操作（#9）", () => {
  it("「書く」でクリックすると置き、右クリックで消す", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseUp(window);
    expect(count()).toBe("1");

    fireEvent.contextMenu(scroller, cell);
    expect(count()).toBe("0");
  });

  it("ツールバーで「消す」に切りかえると、クリックで消す", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseUp(window);

    const erase = screen.getByRole("button", { name: "⌫ 消す" });
    fireEvent.click(erase);
    expect(erase).toHaveAttribute("aria-pressed", "true");

    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseUp(window);
    expect(count()).toBe("0");
  });

  it("鍵盤の上を押しても置かない", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { clientX: 5, clientY: cell.clientY, button: 0 });
    expect(count()).toBe("0");
  });

  it("スクロールバーの上を押しても、置かない・消さない", () => {
    const { scroller, count } = renderRoll();
    // 右と下のスクロールバー（見えている所 800×600 の外）
    fireEvent.mouseDown(scroller, { clientX: 805, clientY: cell.clientY, button: 0 });
    fireEvent.mouseDown(scroller, { clientX: cell.clientX, clientY: 605, button: 0 });
    expect(count()).toBe("0");

    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(scroller, { clientX: 805, clientY: cell.clientY });
    expect(count()).toBe("1");
  });
});

describe("PianoRoll のドラッグ（#10）", () => {
  it("音符をドラッグすると、離したときに動く。ドラッグ中はカーソルの形が変わる", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 }); // 0 tick から 16 分音符を置く
    fireEvent.mouseUp(window);
    expect(count()).toBe("1");

    // 音符の左側をつかんで、右に 1 拍（42.5px）・1 行下へ
    fireEvent.mouseMove(scroller, { clientX: KEYBOARD_WIDTH + 2, clientY: cell.clientY });
    expect(scroller.className).toContain("cursor-grab");
    fireEvent.mouseDown(scroller, { clientX: KEYBOARD_WIDTH + 2, clientY: cell.clientY, button: 0 });
    expect(scroller.className).toContain("cursor-grabbing");
    fireEvent.mouseMove(window, { clientX: KEYBOARD_WIDTH + 45, clientY: cell.clientY + ROW_HEIGHT });
    fireEvent.mouseUp(window);

    expect(count()).toBe("1");
    expect(scroller.className).not.toContain("cursor-grabbing");
    // 元の場所はもう空いているので、押すと新しく置ける
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseUp(window);
    expect(count()).toBe("2");
  });

  it("ドラッグ中に Esc キー・ほかの画面への切りかえ（blur）で取り消す", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 }); // 0 tick から 16 分音符を置く
    fireEvent.mouseUp(window);
    const grab = { clientX: KEYBOARD_WIDTH + 2, clientY: cell.clientY, button: 0 };
    const away = { clientX: KEYBOARD_WIDTH + 45, clientY: cell.clientY };

    for (const cancel of [
      () => fireEvent.keyDown(window, { key: "Escape" }),
      () => fireEvent.blur(window),
    ]) {
      fireEvent.mouseDown(scroller, grab);
      fireEvent.mouseMove(window, away);
      cancel();
      expect(scroller.className).not.toContain("cursor-grabbing");
      fireEvent.mouseUp(window);
      // 動いていないので、元の場所を押すとドラッグが始まり、新しくは置かない
      expect(count()).toBe("1");
    }
    fireEvent.mouseDown(scroller, grab);
    expect(scroller.className).toContain("cursor-grabbing");
  });
});

/** 音符の長さと、元に戻すボタン */
function PlaceProbe() {
  const notes = useEditorStore((s) => s.song.tracks.find((t) => t.part === "melody")!.notes);
  const undo = useEditorStore((s) => s.undo);
  return (
    <>
      <output aria-label="長さ">{notes.map((n) => n.duration).join(",")}</output>
      <button onClick={() => undo()}>テスト用の元に戻す</button>
    </>
  );
}

describe("PianoRoll の押したまま横に置く操作（#75）", () => {
  const renderPlace = () => {
    render(
      <EditorStoreProvider>
        <PianoRoll />
        <PlaceProbe />
      </EditorStoreProvider>,
    );
    const scroller = screen.getByTestId("piano-roll-scroll");
    Object.defineProperty(scroller, "clientWidth", { value: 800 });
    Object.defineProperty(scroller, "clientHeight", { value: 600 });
    return { scroller, lengths: () => screen.getByRole("status", { name: "長さ" }).textContent };
  };

  it("離したときにその長さの音符を置き、元に戻す 1 回で消える", () => {
    const { scroller, lengths } = renderPlace();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    // 右に 1 拍（42.5px）
    fireEvent.mouseMove(window, { clientX: KEYBOARD_WIDTH + 43, clientY: cell.clientY });
    expect(lengths()).toBe("");
    fireEvent.mouseUp(window);
    expect(lengths()).toBe("480");

    fireEvent.click(screen.getByRole("button", { name: "テスト用の元に戻す" }));
    expect(lengths()).toBe("");
  });

  it("ドラッグ中に Esc キーで取り消すと置かない", () => {
    const { scroller, lengths } = renderPlace();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    fireEvent.mouseMove(window, { clientX: KEYBOARD_WIDTH + 43, clientY: cell.clientY });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseUp(window);
    expect(lengths()).toBe("");
  });
});
