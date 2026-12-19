import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import { emptyHistory, HISTORY_LIMIT, record, redo, undo } from "./history";

/** テンポだけちがう曲（見分けやすいように） */
const songOf = (tempo: number): Song => ({ ...createInitialSong(), tempo });

describe("履歴（#14、09 の 4章）", () => {
  it("記録した前の曲に戻り、やり直すと戻す前の曲になる", () => {
    const a = songOf(100);
    const b = songOf(110);
    const h = record(emptyHistory, a);

    const undone = undo(h, b);
    expect(undone?.song).toBe(a);
    const redone = redo(undone!.history, a);
    expect(redone?.song).toBe(b);
    expect(redone?.history.past).toEqual([a]);
    expect(redone?.history.future).toEqual([]);
  });

  it("戻すものが無いとき・やり直すものが無いときは null", () => {
    expect(undo(emptyHistory, songOf(100))).toBeNull();
    expect(redo(emptyHistory, songOf(100))).toBeNull();
  });

  it("新しく記録すると、やり直しの履歴は消える", () => {
    const h = undo(record(emptyHistory, songOf(100)), songOf(110))!.history;
    expect(h.future).toHaveLength(1);
    const next = record(h, songOf(100));
    expect(next.future).toEqual([]);
  });

  it(`記録は ${HISTORY_LIMIT} 回分までで、古いものから捨てる`, () => {
    let h = emptyHistory;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h = record(h, songOf(40 + i));
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0].tempo).toBe(45);
    expect(h.past[HISTORY_LIMIT - 1].tempo).toBe(40 + HISTORY_LIMIT + 4);
  });

  it("元の履歴は書きかえない", () => {
    const h = record(emptyHistory, songOf(100));
    undo(h, songOf(110));
    record(h, songOf(120));
    expect(h.past).toHaveLength(1);
    expect(h.future).toHaveLength(0);
    expect(emptyHistory.past).toHaveLength(0);
  });
});
