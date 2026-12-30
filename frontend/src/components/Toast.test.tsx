// お知らせ（トースト。06 の 3.5）のテスト
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast, type ToastTone } from "./Toast";

/** 押すとお知らせを出すボタン */
function Trigger({ message, tone }: { message: string; tone?: ToastTone }) {
  const show = useToast();
  return (
    <button type="button" onClick={() => show(message, tone)}>
      {`出す:${message}`}
    </button>
  );
}
const fire = (message: string) => fireEvent.click(screen.getByRole("button", { name: `出す:${message}` }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("トースト", () => {
  it("知らせは 4 秒で消える。× で先に消せる", () => {
    render(
      <ToastProvider>
        <Trigger message="保存しました" />
      </ToastProvider>,
    );
    fire("保存しました");
    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
    act(() => vi.advanceTimersByTime(3999));
    expect(screen.getByRole("status")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fire("保存しました");
    fireEvent.click(screen.getByRole("button", { name: "お知らせを閉じる" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("失敗の知らせ（赤）は自動では消さない", () => {
    render(
      <ToastProvider>
        <Trigger message="保存できませんでした" tone="error" />
      </ToastProvider>,
    );
    fire("保存できませんでした");
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole("alert")).toHaveTextContent("保存できませんでした");
  });

  it("いくつも出たら最大 3 つまで（古いものから消す）", () => {
    render(
      <ToastProvider>
        {["1", "2", "3", "4"].map((m) => (
          <Trigger key={m} message={m} />
        ))}
      </ToastProvider>,
    );
    ["1", "2", "3", "4"].forEach(fire);
    expect(screen.getAllByRole("status").map((el) => el.textContent?.replace("×", ""))).toEqual(["2", "3", "4"]);
  });

  it("ToastProvider の外では何もしない（落ちない）", () => {
    render(<Trigger message="x" />);
    expect(() => fire("x")).not.toThrow();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
