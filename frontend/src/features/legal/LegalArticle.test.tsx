import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SiteFooter } from "@/components/SiteFooter";
import { LegalArticle } from "./LegalArticle";
import { privacyPolicy } from "./privacy";
import { termsOfService } from "./terms";

describe("LegalArticle", () => {
  it("題名・版・制定日と、目次から各条へのリンクを出す", () => {
    render(<LegalArticle doc={termsOfService} />);

    expect(screen.getByRole("heading", { level: 1, name: "利用規約" })).toBeInTheDocument();
    expect(screen.getByText(/版 1\.0/)).toBeInTheDocument();
    const toc = screen.getByRole("navigation", { name: "目次" });
    const links = within(toc).getAllByRole("link");
    expect(links).toHaveLength(termsOfService.sections.length);
    // 目次のリンク先の見出しが本当にある
    for (const s of termsOfService.sections) {
      expect(document.getElementById(s.id)).not.toBeNull();
    }
  });

  it("箇条書きの段落はリストで出す", () => {
    render(<LegalArticle doc={privacyPolicy} />);

    expect(screen.getByRole("heading", { level: 2, name: "1. 集める情報" })).toBeInTheDocument();
    expect(screen.getAllByRole("list").length).toBeGreaterThan(1);
  });

  it.each([termsOfService, privacyPolicy])("$title の目次の id は重ならない", (doc) => {
    const ids = doc.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("SiteFooter", () => {
  it("利用規約とプライバシーポリシーへのリンクがある", () => {
    render(<SiteFooter />);

    expect(screen.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "プライバシーポリシー" })).toHaveAttribute("href", "/privacy");
  });
});
