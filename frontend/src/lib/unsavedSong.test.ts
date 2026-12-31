// 保存できていない曲データのブラウザへの退避（D-06、#118）のテスト
import { beforeEach, describe, expect, it } from "vitest";
import { clearAllBackups, clearBackup, readBackup, writeBackup } from "./unsavedSong";

const id = "0193f6a2-0000-7000-8000-0000000000a1";

beforeEach(() => localStorage.clear());

describe("曲データの退避", () => {
  it("書いたものを読め、消せる。曲ごとに分かれる", () => {
    writeBackup(id, { tempo: 90 }, 3);
    expect(readBackup(id)).toEqual({ data: { tempo: 90 }, revision: 3 });
    expect(readBackup("other")).toBeNull();
    clearBackup(id);
    expect(readBackup(id)).toBeNull();
  });

  it("まとめて消すと、すべての曲の退避が消え、ほかのものは残る（退会、#143）", () => {
    writeBackup("a", {}, 1);
    writeBackup("b", {}, 1);
    writeBackup("c", {}, 1);
    localStorage.setItem("other", "x");
    clearAllBackups();
    expect(Object.keys(localStorage)).toEqual(["other"]);
  });

  it("壊れた中身は無かったことにする", () => {
    localStorage.setItem(`daw:unsaved:${id}`, "{broken");
    expect(readBackup(id)).toBeNull();
    localStorage.setItem(`daw:unsaved:${id}`, JSON.stringify({ data: 1 }));
    expect(readBackup(id)).toBeNull();
    localStorage.setItem(`daw:unsaved:${id}`, JSON.stringify({ data: "x", revision: 1 }));
    expect(readBackup(id)).toBeNull();
  });

  it("ブラウザに書けない（容量いっぱいなど）ときも落ちない", () => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      expect(() => writeBackup(id, { tempo: 90 }, 3)).not.toThrow();
    } finally {
      Storage.prototype.setItem = orig;
    }
  });
});
