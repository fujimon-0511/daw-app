import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";

describe("Button", () => {
  it("押すと onClick が呼ばれる", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>保存</Button>);

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("使えないときは押しても onClick が呼ばれない", async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} disabled>
        保存
      </Button>,
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("type を書かないときは submit にならない（フォームを勝手に送らない）", () => {
    render(<Button>保存</Button>);

    expect(screen.getByRole("button", { name: "保存" })).toHaveAttribute("type", "button");
  });
});
