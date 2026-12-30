// お知らせ（トースト。06 の 3.5）のテスト
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./Toast";

let show: ReturnType<typeof useToast>;
function Grab() {
  show = useToast();
  return null;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("トースト", () => {
  it("知らせは 4 秒で消える。× で先に消せる", () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    act(() => show("保存しました"));
    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
    act(() => vi.advanceTimersByTime(3999));
    expect(screen.getByText("保存しました")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("保存しました")).not.toBeInTheDocument();

    act(() => show("もう一度"));
    fireEvent.click(screen.getByRole("button", { name: "お知らせを閉じる" }));
    expect(screen.queryByText("もう一度")).not.toBeInTheDocument();
  });

  it("失敗の知らせ（赤）は自動では消さない", () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    act(() => show("保存できませんでした", "error"));
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole("alert")).toHaveTextContent("保存できませんでした");
  });

  it("いくつも出たら最大 3 つまで（古いものから消す）", () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    act(() => {
      show("1");
      show("2");
      show("3");
      show("4");
    });
    expect(screen.queryByText("1")).not.toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("ToastProvider の外では何もしない（落ちない）", () => {
    render(<Grab />);
    expect(() => show("x")).not.toThrow();
  });
});
