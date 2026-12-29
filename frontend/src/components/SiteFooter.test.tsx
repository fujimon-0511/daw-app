import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { copyrightYears } from "./CopyrightYears";
import { SiteFooter } from "./SiteFooter";

describe("copyrightYears", () => {
  it("始めた年のうちは 1 つだけ", () => {
    expect(copyrightYears(2026)).toBe("2026");
  });

  it("年が変わったら「始めた年–今年」", () => {
    expect(copyrightYears(2027)).toBe("2026–2027");
  });
});

describe("SiteFooter", () => {
  afterEach(() => vi.useRealTimers());

  it("今の年が変わると、表示の年も変わる", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2028-03-01T12:00:00Z"));
    render(<SiteFooter />);
    expect(screen.getByRole("contentinfo")).toHaveTextContent("© 2026–2028 作曲支援アプリ");
  });
});
