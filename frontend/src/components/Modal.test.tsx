// ダイアログ（06 の 3.7）の Tab 移動のテスト
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { Modal } from "./Modal";

/** 右下のボタンを置かないので、中身の最後が「Tab で移れる最後の部品」になる */
function open(children: ReactNode) {
  render(
    <Modal title="テスト" onClose={() => {}} footer={null}>
      {children}
    </Modal>,
  );
}
const closeButton = () => screen.getByRole("button", { name: "閉じる" });
const radio = (name: string) => screen.getByRole("radio", { name });

/** 最初（×）で Shift+Tab すると、Tab で移れる最後の部品に回る */
function expectLast(el: HTMLElement) {
  closeButton().focus();
  fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
  expect(el).toHaveFocus();
  // 最後で Tab すると、最初（×）に戻る
  fireEvent.keyDown(window, { key: "Tab" });
  expect(closeButton()).toHaveFocus();
}

function Radios({ checked, disabled }: { checked?: string; disabled?: string }) {
  return ["a", "b", "c"].map((v) => (
    <label key={v}>
      <input type="radio" name="g" defaultChecked={v === checked} disabled={v === disabled} />
      {v}
    </label>
  ));
}

describe("Modal の Tab 移動", () => {
  it("ラジオのグループは、チェック済みの 1 つだけで止まる", () => {
    open(<Radios checked="b" />);
    expectLast(radio("b"));
  });

  it("チェックが無いグループは、最初の 1 つで止まる", () => {
    open(<Radios />);
    expectLast(radio("a"));
  });

  it("最初のラジオが使えないときは、次のラジオで止まる", () => {
    open(<Radios disabled="a" />);
    expectLast(radio("b"));
  });

  it("名前が違うラジオは、別のグループになる", () => {
    open(
      <>
        <input type="radio" name="x" aria-label="x" />
        <input type="radio" name="y" aria-label="y" />
      </>,
    );
    expectLast(radio("y"));
  });

  it.each([
    ["自分が display:none", <button key="1" style={{ display: "none" }}>隠れ</button>],
    ["自分が visibility:hidden", <button key="2" style={{ visibility: "hidden" }}>隠れ</button>],
    [
      "祖先が display:none",
      <div key="3" style={{ display: "none" }}>
        <div>
          <button>隠れ</button>
        </div>
      </div>,
    ],
    [
      "祖先が visibility:hidden",
      <div key="4" style={{ visibility: "hidden" }}>
        <button>隠れ</button>
      </div>,
    ],
    [
      "[hidden] の中",
      <div key="5" hidden>
        <button>隠れ</button>
      </div>,
    ],
    ["disabled", <button key="6" disabled>隠れ</button>],
    ["tabindex=-1", <button key="7" tabIndex={-1}>隠れ</button>],
  ])("%s の部品は飛ばす", (_, hidden) => {
    open(
      <>
        <button>見える</button>
        {hidden}
      </>,
    );
    expectLast(screen.getByRole("button", { name: "見える" }));
  });
});

describe("Modal を開いた直後のフォーカス", () => {
  const textbox = (name: string) => screen.getByRole("textbox", { name });

  it("最初の入力欄が隠れていれば、次の見える欄に移る", () => {
    open(
      <>
        <div style={{ display: "none" }}>
          <input aria-label="隠れ1" />
        </div>
        <div hidden>
          <input aria-label="隠れ2" />
        </div>
        <input aria-label="見える" />
      </>,
    );
    expect(textbox("見える")).toHaveFocus();
  });

  it("disabled の入力欄は飛ばす", () => {
    open(
      <>
        <input aria-label="使えない" disabled />
        <input aria-label="使える" />
      </>,
    );
    expect(textbox("使える")).toHaveFocus();
  });

  it("ラジオのグループは、チェック済みのラジオに移る", () => {
    open(<Radios checked="b" />);
    expect(radio("b")).toHaveFocus();
  });
});
