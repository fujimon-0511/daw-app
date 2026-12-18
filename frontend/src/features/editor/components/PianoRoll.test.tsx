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
  return {
    scroller: screen.getByTestId("piano-roll-scroll"),
    count: () => screen.getByRole("status", { name: "メロディの音符" }).textContent,
  };
}

// jsdom では箱の位置が 0,0 なので、clientX・clientY がそのままピアノロールの中の座標になる
const cell = { clientX: KEYBOARD_WIDTH + 10, clientY: RULER_HEIGHT + ROW_HEIGHT * 3 + 5 };

describe("PianoRoll の操作（#9）", () => {
  it("「書く」でクリックすると置き、右クリックで消す", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    expect(count()).toBe("1");

    fireEvent.contextMenu(scroller, cell);
    expect(count()).toBe("0");
  });

  it("ツールバーで「消す」に切りかえると、クリックで消す", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { ...cell, button: 0 });

    const erase = screen.getByRole("button", { name: "⌫ 消す" });
    fireEvent.click(erase);
    expect(erase).toHaveAttribute("aria-pressed", "true");

    fireEvent.mouseDown(scroller, { ...cell, button: 0 });
    expect(count()).toBe("0");
  });

  it("鍵盤の上を押しても置かない", () => {
    const { scroller, count } = renderRoll();
    fireEvent.mouseDown(scroller, { clientX: 5, clientY: cell.clientY, button: 0 });
    expect(count()).toBe("0");
  });
});
