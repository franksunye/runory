// Execute the same standalone file as both deployments. The fake host has no
// network and records only the tag loader, consent controls and GA command queue.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PUBLIC_MARKETING_PATHS } from "./public-marketing-routes";

const program = readFileSync(new URL("../../public/runory-analytics.js", import.meta.url), "utf8");
const site = "https://getrunory.com";
const cloud = "https://runory.vercel.app";
const preference = "runory.analytics.v1";
const grant = { choice: "granted" };
type Browser = EventTarget & {
  dataLayer?: IArguments[];
  runoryTrack?: (event: string, options?: Record<string, string>) => boolean;
  runoryAnalyticsEnabled?: () => boolean;
};

function simulate(url: string, opts: {
  choice?: string; referrer?: string; gpc?: boolean; storageBlocked?: boolean; demo?: boolean;
} = {}) {
  const location = new URL(url);
  const window: Browser = new EventTarget();
  const controls = new Map<string, EventTarget>();
  function control(key: string) {
    if (!controls.has(key)) controls.set(key, new EventTarget());
    return controls.get(key)!;
  }
  const loads: { src: string; referrerPolicy: string }[] = [];
  const cookies: string[] = [];
  const stored = new Map<string, string>();
  if (opts.choice) stored.set(preference, opts.choice);
  const storage = {
    getItem(key: string) {
      if (opts.storageBlocked) throw new Error("Disabled");
      return stored.get(key);
    },
    setItem(key: string, value: string) {
      if (opts.storageBlocked) throw new Error("Disabled");
      stored.set(key, value);
    },
  };
  const document = {
    title: "private-title", referrer: opts.referrer, documentElement: { lang: "en" },
    body: { dataset: { runoryDemo: String(opts.demo) }, append() {} },
    head: { append: (el: typeof loads[number]) => loads.push(el) },
    createElement: () => ({ attachShadow: () => ({ querySelector: control }) }),
    querySelectorAll: () => [],
    set cookie(value: string) { cookies.push(value); },
  };
  runInNewContext(program, {
    location, document, window, navigator: { globalPrivacyControl: opts.gpc },
    URL, Event, localStorage: storage, sessionStorage: storage,
  });
  const calls = () => (window.dataLayer || []).map(args => Array.from(args));
  return {
    window, location, loads, stored, cookies, calls,
    click: (name: string) => control("[data-runory-" + name + "]").dispatchEvent(new Event("click")),
    events: () => calls().filter(c => c[0] === "event"),
    navigate(path: string) {
      location.pathname = path;
      window.runoryTrack?.("page_view");
    },
  };
}

describe("shared Runory analytics tag", () => {
  it("stays inert off production, with a privacy signal, and when storage is blocked", () => {
    for (const origin of [
      "http://getrunory.com", "https://getrunory.com.example.org", "https://demo.getrunory.com",
      "https://runory-preview.vercel.app", "http://localhost:3000", "https://customer.example.org",
    ]) {
      expect(simulate(origin + "/en/", grant).window.runoryTrack).toBeUndefined();
    }
    expect(simulate(cloud + "/en/", { ...grant, demo: true }).window.runoryTrack).toBeUndefined();
    expect(simulate(site + "/en/", { ...grant, gpc: true }).window.runoryTrack).toBeUndefined();
    const blocked = simulate(site + "/en/", { storageBlocked: true });
    blocked.click("accept");
    expect(blocked.loads).toEqual([]);
    expect(blocked.calls()).toEqual([]);
  });

  it("does not queue pre-consent actions and revokes in this tab and on storage changes", () => {
    const tab = simulate(site + "/en/demo/");
    expect(tab.window.runoryTrack?.("demo_start")).toBe(false);
    tab.click("decline");
    expect(tab.loads).toHaveLength(0);
    expect(tab.calls()).toEqual([]);
    tab.click("accept");
    expect(tab.window.runoryAnalyticsEnabled?.()).toBe(true);
    expect(tab.loads).toHaveLength(1);
    expect(tab.loads[0].referrerPolicy).toBe("no-referrer");
    expect(tab.calls()[0]).toEqual(["consent", "default", {
      ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied",
    }]);
    const config = tab.calls().find(call => call[0] === "config")!;
    expect(config[1]).toBe("G-D74D785880");
    expect(tab.loads[0].src).toBe("https://www.googletagmanager.com/gtag/js?id=" + config[1]);
    expect(config[2]).toMatchObject({
      send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
    });
    expect(tab.window.runoryTrack?.("workspace_created")).toBe(false);
    tab.click("decline");
    expect(tab.window.runoryTrack?.("demo_view_work_order")).toBe(false);
    expect(tab.cookies.some(cookie => cookie.startsWith("_ga=; Max-Age=0"))).toBe(true);
    tab.click("accept");
    expect(tab.loads).toHaveLength(1);
    tab.stored.clear();
    tab.window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
    expect(tab.window.runoryAnalyticsEnabled?.()).toBe(false);
    expect(tab.events().map(e => e[1])).toEqual(["page_view"]);
  });

  it("sets redacted global defaults before the Google container can auto-configure", () => {
    const tab = simulate(cloud + "/w/private-org/work-orders/private-id?key=private-token", {
      ...grant, referrer: "https://chatgpt.com/c/private-conversation",
    });
    const calls = tab.calls();
    expect(calls.slice(0, 5).map(c => c[0])).toEqual(["consent", "consent", "set", "js", "config"]);
    expect(calls[1]).toMatchObject(["consent", "update", { analytics_storage: "granted", ad_storage: "denied" }]);
    expect(calls[2][1]).toEqual(calls[4][2]);
    expect(calls[2][1]).toMatchObject({
      send_page_view: false, page_title: "Runory | workspace",
      page_location: cloud + "/workspace/", page_referrer: "https://chatgpt.com/",
      allow_google_signals: false, allow_ad_personalization_signals: false,
    });
    expect(JSON.stringify(calls)).not.toContain("private-");
    expect(tab.events().map(e => e[1])).toEqual(["page_view"]);
  });

  it("normalizes all published routes and drops unknown event fields, titles, queries and fragments", () => {
    for (const route of [...PUBLIC_MARKETING_PATHS, "/demo", "/demo/tour"]) {
      const url = site + "/zh" + route + "/";
      const tab = simulate(url + "?name=private-user#private-record", {
        ...grant, referrer: "https://chatgpt.com/c/private-conversation",
      });
      expect(tab.events()[0][2]).toMatchObject({ page_location: url, page_referrer: "https://chatgpt.com/", language: "zh" });
      expect(JSON.stringify(tab.calls())).not.toContain("private-");
    }
    const tab = simulate(site + "/en/templates/repair-work-order/?debug_mode=true", {
      ...grant, referrer: "https://www.google.com.private-domain.org/",
    });
    expect(tab.events()[0][2].page_referrer).toBe("");
    expect(tab.events()[0][2]).not.toHaveProperty("debug_mode");
    tab.window.runoryTrack?.("copy_agent_prompt", { prompt_role: "dispatcher", text: "private-text" });
    tab.window.runoryTrack?.("copy_agent_prompt", { prompt_role: "private-role" });
    expect(tab.events()[1][2].prompt_role).toBe("dispatcher");
    expect(tab.events()[2][2]).not.toHaveProperty("prompt_role");
    expect(JSON.stringify(tab.calls())).not.toContain("private-");
  });

  it("counts Cloud link intent only on the public site and drops all link parameters", () => {
    for (const slug of ["templates", "templates/field-service-report"]) {
      const url = "/en/" + slug + "/";
      const web = simulate(site + url + "?email=private-user#private-fragment", grant);
      expect(web.window.runoryTrack?.("cloud_click", { url: cloud + "/en/login?starter=repair" })).toBe(true);
      expect(web.events().map(event => event[1])).toEqual(["page_view", "cloud_click"]);
      expect(web.events()[1][2]).toMatchObject({ page_location: site + url, content_group: "templates" });
      expect(JSON.stringify(web.calls())).not.toMatch(/private-|starter=repair|vercel/);
      expect(simulate(cloud + url, grant).loads).toEqual([]);
    }
    const login = simulate(cloud + "/en/login?starter=repair", grant);
    expect(login.window.runoryTrack?.("cloud_click")).toBe(false);
    expect(login.events().map(event => event[1])).toEqual(["page_view"]);
    expect(login.events()[0][2].page_location).toBe(cloud + "/en/login/");
  });

  it("pauses on sensitive paths, resumes on allowed SPA transitions and never sends private identifiers", () => {
    const tab = simulate(cloud + "/admin", grant);
    expect(tab.loads).toEqual([]);
    tab.navigate("/en/login");
    tab.navigate("/en/login");
    expect(tab.events()).toHaveLength(1);
    expect(tab.window.runoryTrack?.("login")).toBe(true);
    for (const path of ["/admin", "/account", "/m/account", "/en/access", "/zh/access", "/api", "/demo",
      "/p/private-page", "/m/w/private-team/account", "/m/w/private-team/work/123/form",
      "/m/w/private-team/future-route", "/m/w/private-team/visits/sv_1/records/submission",
      ...["api-keys", "billing", "audit", "export", "manage", "outbox", "migration", "future-route",
        "planning/private-export", "work-orders/order-1/audit", "companies/%2Fexport"].map(key => "/w/private-team/" + key),
    ]) {
      expect(simulate(cloud + path, grant).loads).toHaveLength(0);
      tab.navigate(path);
      expect(tab.window.runoryTrack?.("sign_up")).toBe(false);
    }
    tab.navigate("/w/private-team/work-orders/private-order");
    tab.navigate("/w/private-team/work-orders/private-order");
    expect(tab.window.runoryTrack?.("first_visit_scheduled", { name: "private-name" })).toBe(true);
    expect(tab.window.runoryTrack?.("demo_complete")).toBe(false);
    expect(tab.events().map(e => e[1])).toEqual(["page_view", "login", "page_view", "first_visit_scheduled"]);
    expect(JSON.stringify(tab.calls())).not.toContain("private-");
  });

  it("allows the first repair flow without opening arbitrary workspace pages", () => {
    const tab = simulate(cloud + "/dashboard", grant);
    const paths = [
      ...["dashboard", "companies/new", "service-sites/new", "work-orders/new", "work-orders",
        "work-orders/wo_1", "service-visits/visit-1", "planning/"].map(key => "/w/private-team/" + key),
      "/m/w/private-team",
      ...["schedule", "work-orders", "work-orders/wo_1", "visits/visit-1"].map(key => "/m/w/private-team/" + key),
    ];
    for (const path of paths) tab.navigate(path);
    expect(tab.events()).toHaveLength(1 + paths.length);
    expect(tab.loads).toHaveLength(1);
    expect(JSON.stringify(tab.calls())).not.toContain("private-");
  });

  it("marks only the explicit consented test session as internal traffic", () => {
    const tab = simulate(cloud + "/en/login#runory-analytics-check");
    expect(tab.stored.size).toBe(0);
    tab.click("accept");
    expect(tab.events()[0][2]).toMatchObject({ traffic_type: "internal", debug_mode: true });
    expect(JSON.stringify(tab.calls())).not.toContain("#");
  });
});
