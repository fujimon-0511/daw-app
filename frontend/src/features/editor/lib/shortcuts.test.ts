import { describe, expect, it } from "vitest";
import { historyActionOf, isSaveShortcut, isTextField, type KeyLike } from "./shortcuts";

const key = (k: string, mods: Partial<Omit<KeyLike, "key">> = {}): KeyLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("historyActionOf（Ctrl／Cmd の判定、F-21・06 の 7.8）", () => {
  it("Windows など：Ctrl+Z で戻す、Ctrl+Y・Ctrl+Shift+Z でやり直す", () => {
    expect(historyActionOf(key("z", { ctrlKey: true }), false)).toBe("undo");
    expect(historyActionOf(key("y", { ctrlKey: true }), false)).toBe("redo");
    expect(historyActionOf(key("Z", { ctrlKey: true, shiftKey: true }), false)).toBe("redo");
  });

  it("Mac：Cmd+Z で戻す、Cmd+Shift+Z・Cmd+Y でやり直す", () => {
    expect(historyActionOf(key("z", { metaKey: true }), true)).toBe("undo");
    expect(historyActionOf(key("Z", { metaKey: true, shiftKey: true }), true)).toBe("redo");
    expect(historyActionOf(key("y", { metaKey: true }), true)).toBe("redo");
  });

  it("Mac では Ctrl+Z、Windows では Cmd（Win キー）+Z を使わない", () => {
    expect(historyActionOf(key("z", { ctrlKey: true }), true)).toBeNull();
    expect(historyActionOf(key("z", { metaKey: true }), false)).toBeNull();
  });

  it("Ctrl を押していない・Alt も押している・ほかのキーは何もしない", () => {
    expect(historyActionOf(key("z"), false)).toBeNull();
    expect(historyActionOf(key("z", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(historyActionOf(key("x", { ctrlKey: true }), false)).toBeNull();
    expect(historyActionOf(key("Y", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
  });
});

describe("isTextField（入力欄ではブラウザの取り消しにまかせる）", () => {
  const el = (html: string) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    return box.firstElementChild;
  };

  it("文字・数の入力欄、textarea、編集できる要素は true", () => {
    expect(isTextField(el('<input type="number">'))).toBe(true);
    expect(isTextField(el("<input>"))).toBe(true);
    expect(isTextField(el("<textarea></textarea>"))).toBe(true);
    expect(isTextField(el('<div contenteditable="true"></div>'))).toBe(true);
  });

  it("ボタン・選択欄・チェック・スライダー・何もない所は false（曲の元に戻すを使う）", () => {
    expect(isTextField(el("<button></button>"))).toBe(false);
    expect(isTextField(el("<select></select>"))).toBe(false);
    expect(isTextField(el('<input type="checkbox">'))).toBe(false);
    expect(isTextField(el('<input type="range">'))).toBe(false);
    expect(isTextField(null)).toBe(false);
  });
});

describe("isSaveShortcut（Ctrl／Cmd+S で保存、#64）", () => {
  it("Windows は Ctrl+S、Mac は Cmd+S。Shift・Alt つきや反対のキーでは保存しない", () => {
    expect(isSaveShortcut(key("s", { ctrlKey: true }), false)).toBe(true);
    expect(isSaveShortcut(key("S", { ctrlKey: true }), false)).toBe(true);
    expect(isSaveShortcut(key("s", { metaKey: true }), true)).toBe(true);
    expect(isSaveShortcut(key("s", { metaKey: true }), false)).toBe(false);
    expect(isSaveShortcut(key("s", { ctrlKey: true }), true)).toBe(false);
    expect(isSaveShortcut(key("s", { ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isSaveShortcut(key("s", { ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isSaveShortcut(key("s"), false)).toBe(false);
  });
});
