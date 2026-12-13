import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ workspaceId: "repair-one" as string | undefined, pathname: "/m/w/repair-one" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceId: route.workspaceId }),
  usePathname: () => route.pathname,
}));
vi.mock("@/i18n/locale-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
import MobileLayout from "./layout";

beforeEach(() => {
  vi.stubGlobal("React", React);
  route.workspaceId = "repair-one";
  route.pathname = "/m/w/repair-one";
});
afterEach(() => vi.unstubAllGlobals());

function render() {
  return renderToStaticMarkup(createElement(MobileLayout, { children: "Field work" }));
}

describe("workspace mobile account navigation", () => {
  it("keeps the Me destination inside the current workspace", () => {
    const html = render();
    expect(html).toContain('href="/m/w/repair-one/account"');
    expect(html).not.toContain('href="/m/account');
  });

  it("keeps navigation visible in account settings and highlights only Me", () => {
    route.pathname = "/m/w/repair-one/account";
    const html = render();
    const activeLinks = html.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? [];
    expect(html).toContain('aria-label="common.mobileNavigation"');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0]).toContain('href="/m/w/repair-one/account"');
  });

  it("does not invent a workspace on the legacy unscoped entry", () => {
    route.workspaceId = undefined;
    route.pathname = "/m/account";
    expect(render()).not.toContain('aria-label="common.mobileNavigation"');
  });

  it("names the assigned queue My Work and keeps its root destination", () => {
    const html = render();
    expect(html).toContain("myWork.title");
    const activeLinks = html.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? [];
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0]).toContain('href="/m/w/repair-one"');
  });

  it.each(["customers", "quotes", "explore"])("does not highlight My Work on %s", (path) => {
    route.pathname = `/m/w/repair-one/${path}`;
    const html = render();
    const activeLinks = html.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? [];
    expect(activeLinks.some((link) => link.includes('href="/m/w/repair-one"'))).toBe(false);
  });

  it.each(["visits/visit-one", "visits/visit-one/records/submission-one", "work/item-one/form"])("leaves %s to its own execution dock", (path) => {
    route.pathname = `/m/w/repair-one/${path}`;
    const html = render();
    expect(html).not.toContain('aria-label="common.mobileNavigation"');
    expect(html).toContain("Field work");
  });
});
