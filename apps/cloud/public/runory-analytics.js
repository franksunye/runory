// One opt-in tag for the first-party website and hosted Cloud only. The site
// builder copies this file verbatim. Keep enhanced measurement off in GA4.
(() => {
  "use strict";
  const site = location.origin === "https://getrunory.com";
  const cloud = location.origin === "https://runory.vercel.app";
  if ((!site && !cloud) || window.runoryTrack ||
      (cloud && document.body.dataset.runoryDemo === "true")) return;

  const id = "G-D74D785880";
  const preference = "runory.analytics.v1";
  const qaKey = "runory.analytics.qa";
  const disableKey = "ga-disable-" + id;
  const events = new Set(site ? [
    "view_solution", "view_template", "view_guide", "copy_agent_prompt",
    "copy_blank_form", "print_form_click",
    "demo_start", "demo_view_work_order", "demo_complete", "demo_tour_start",
    "demo_click", "cloud_click", "select_template", "download_release", "view_release",
  ] : ["sign_up", "login", "workspace_created", "template_installed", "first_visit_scheduled"]);

  // Never relay a raw route, query, fragment, page title or arbitrary referrer.
  // A Cloud path can contain a workspace, record, user-supplied object key or token.
  const published = new Set([
    "", "product", "solutions", "solutions/home-services", "solutions/hvac",
    "solutions/waterproofing", "solutions/waterproofing-repair", "solutions/repair-job-management",
    "templates/repair-work-order", "guides/assemble-repair-software-with-ai",
    "demo", "demo/tour", "voice", "agent", "platform", "pricing", "pilot", "resources",
    "resources/vibe-coding-to-governed-business-systems", "resources/agent-token-efficiency",
    "resources/governed-agent-runtime", "resources/runory-agent-architecture",
    "resources/claude-code-vs-runory", "resources/enterprise-ai-system-of-record",
    "resources/configuration-before-code", "resources/ai-software-productionization-gap",
    "resources/agent-native-field-service", "resources/voice-intake-to-work-order",
    "resources/focused-fsm-pilot", "resources/external-agents-for-sme-software",
    "resources/crm-sales-fsm-operating-loop", "resources/fsm-pilot-in-1-2-weeks",
    "docs", "packs", "open-source", "security",
  ]);
  // These routes exist only in the public website export.
  if (site) {
    published.add("templates");
    published.add("templates/field-service-report");
  }
  const sources = new Set([
    "www.google.com", "google.com", "www.google.co.uk", "www.google.ca", "www.google.com.au",
    "www.bing.com", "bing.com", "duckduckgo.com", "search.yahoo.com", "www.baidu.com",
    "chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com", "copilot.microsoft.com",
    "www.perplexity.ai", "perplexity.ai", "grok.com", "github.com", "www.linkedin.com",
    "www.reddit.com", "x.com", "t.co", "getrunory.com", "runory.vercel.app",
  ]);
  function referrer() {
    try {
      const url = new URL(document.referrer);
      if (url.protocol === "https:" && sources.has(url.hostname)) return "https://" + url.hostname + "/";
    } catch { /* direct visit */ }
    return "";
  }
  function locale() {
    return /^\/(en|zh)(?:\/|$)/.exec(location.pathname)?.[1] ||
      (document.documentElement.lang.startsWith("zh") ? "zh" : "en");
  }
  function eligible() {
    if (site) return true;
    const path = location.pathname;
    if (/^\/(en|zh)\//.test(path)) {
      const key = path.slice(4).replace(/\/$/, "");
      return key === "login" || (published.has(key) && !key.startsWith("demo"));
    }
    // Only the initial setup and repair flow. New screens, arbitrary workspace
    // objects, accounts, administration and customer access stay out by default.
    if (/^\/(dashboard|m)\/?$/.test(path)) return true;
    const desk = /^\/w\/[\w-]+\/(.+?)\/?$/.exec(path);
    if (desk) return /^(dashboard|planning|(companies|service-sites|work-orders|service-visits)(\/[\w-]+)?)$/.test(desk[1]);
    if (/^\/m\/w\/[\w-]+\/?$/.test(path)) return true;
    const mobile = /^\/m\/w\/[\w-]+\/(.+?)\/?$/.exec(path);
    return !!mobile && /^(schedule|explore|(customers|work-orders)(\/[\w-]+)?|(work|visits)\/[\w-]+)$/.test(mobile[1]);
  }
  function page() {
    const lang = locale();
    const path = location.pathname;
    const match = /^\/(en|zh)\/(.*?)\/?$/.exec(path);
    let slug = "other";
    let route = "/";
    if (match && (published.has(match[2]) || (cloud && match[2] === "login"))) {
      slug = match[2] || "home";
      route = "/" + lang + "/" + (match[2] ? match[2] + "/" : "");
    } else if (cloud) {
      if (/^\/dashboard\/?$/.test(path)) slug = "dashboard";
      else if (/^\/m(\/|$)/.test(path)) slug = "mobile";
      else if (/^\/w\//.test(path)) slug = "workspace";
      route = "/" + slug + "/";
    }
    return {
      page_location: location.origin + route,
      page_title: "Runory | " + slug,
      page_referrer: referrer(),
      content_group: cloud ? "cloud" : slug.split("/")[0],
      language: lang,
    };
  }

  function clearCookies() {
    try {
      for (const name of ["_ga", "_ga_" + id.slice(2)]) {
        const expired = name + "=; Max-Age=0; Path=/; Secure; SameSite=Lax";
        document.cookie = expired;
        document.cookie = expired + "; Domain=" + location.hostname;
      }
    } catch { /* Storage is blocked. No GA tag is active. */ }
  }
  if (navigator.globalPrivacyControl === true) { clearCookies(); return; }
  function readChoice() {
    if (navigator.globalPrivacyControl === true) return "denied";
    try { return localStorage.getItem(preference); } catch { return "denied"; }
  }
  function qaSession() {
    // Explicit operator opt-in on this tab only. Never accept an arbitrary
    // query parameter, user ID or debugging value from a visitor's URL.
    try {
      if (location.hash === "#runory-analytics-check") sessionStorage.setItem(qaKey, "1");
      return sessionStorage.getItem(qaKey) === "1";
    } catch { return false; }
  }

  let enabled = false;
  let paused = !eligible();
  let installed = false;
  let lastPath = null;
  let qa = false;
  function gtag() { window.dataLayer.push(arguments); }
  window.runoryAnalyticsEnabled = () => enabled && !paused && eligible() && readChoice() === "granted";
  window.runoryTrack = (name, options) => {
    const blocked = !eligible();
    if (name === "page_view" && paused !== blocked) {
      paused = blocked;
      window[disableKey] = paused || !enabled;
      lastPath = null;
      sync();
    }
    if (!window.runoryAnalyticsEnabled()) return false;
    if (name === "page_view") {
      // Use the real path only for in-memory deduplication, never as GA input.
      if (lastPath === location.pathname) return false;
      lastPath = location.pathname;
      gtag("set", page());
    } else if (!events.has(name)) return false;
    const payload = { ...page(), send_to: id };
    if (name === "copy_agent_prompt") {
      const role = options?.prompt_role;
      if (role === "owner" || role === "dispatcher") payload.prompt_role = role;
    }
    if (qa) Object.assign(payload, { traffic_type: "internal", debug_mode: true });
    gtag("event", name, payload);
    return true;
  };

  const denied = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied" };
  function enable() {
    if (enabled || paused || readChoice() !== "granted") return;
    enabled = true;
    window[disableKey] = false;
    qa = qaSession();
    window.dataLayer = window.dataLayer || [];
    if (!installed) gtag("consent", "default", denied);
    gtag("consent", "update", { ...denied, analytics_storage: "granted" });
    if (!installed) {
      // The Google container can initialize its destination on the js command.
      // Apply the same safe defaults globally BEFORE js and per destination.
      // config alone is too late to suppress a raw automatic first page view.
      const settings = {
        ...page(), send_page_view: false, allow_google_signals: false,
        allow_ad_personalization_signals: false, cookie_domain: "none",
        cookie_flags: "SameSite=Lax;Secure", cookie_expires: 15552000, cookie_update: false,
        ...(qa ? { traffic_type: "internal", debug_mode: true } : {}),
      };
      gtag("set", settings);
      gtag("js", new Date());
      gtag("config", id, settings);
      const tag = document.createElement("script");
      tag.async = true;
      tag.referrerPolicy = "no-referrer";
      tag.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
      document.head.append(tag);
      installed = true;
    }
    window.runoryTrack("page_view");
    window.dispatchEvent(new Event("runory:analytics-enabled"));
  }
  function disable() {
    window[disableKey] = true;
    if (enabled) {
      enabled = false;
      gtag("consent", "update", denied);
      window.dispatchEvent(new Event("runory:analytics-disabled"));
    }
    clearCookies();
  }

  // The same controls appear on both origins. Each origin requires its own
  // permission. Keep styles isolated from both Tailwind and the public site.
  const host = document.createElement("div");
  const ui = host.attachShadow({ mode: "open" });
  ui.innerHTML = `
    <style>
      :host{all:initial;display:block;text-align:center;color-scheme:light}
      [hidden]{display:none!important}
      aside,button{box-sizing:border-box;font:14px/1.45 system-ui,sans-serif;color:#20211f}
      aside{position:fixed;z-index:1000;left:16px;bottom:max(16px,env(safe-area-inset-bottom));background:#fff;border:1px solid #d9dad4;box-shadow:0 4px 22px #17171716;text-align:left}
      aside{width:min(380px,calc(100vw - 32px));padding:16px;border-radius:16px;max-height:80dvh;overflow:auto}
      strong{font-size:15px} p{margin:5px 0 13px;color:#4e514d}
      div{display:flex;gap:10px}button{min-height:42px;border-radius:24px;border:1px solid #c6c8bf;background:#fff;flex:1;font-weight:550;cursor:pointer}
      button:focus-visible{outline:3px solid #7655cd;outline-offset:2px}
      button:hover{background:#f1f1ed}
      [data-runory-privacy]{margin:4px auto 16px;min-height:40px;padding:6px 14px;font-size:13px;color:#4e514d}
      [data-runory-privacy].field{margin-bottom:calc(80px + env(safe-area-inset-bottom))}
    </style>
    <aside hidden aria-labelledby="title" aria-describedby="message">
      <strong id="title"></strong>
      <p id="message"></p>
      <div><button type="button" data-runory-decline></button><button type="button" data-runory-accept></button></div>
    </aside>
    <button type="button" data-runory-privacy hidden></button>`;
  const panel = ui.querySelector("aside");
  const accept = ui.querySelector("[data-runory-accept]");
  const decline = ui.querySelector("[data-runory-decline]");
  const fallback = ui.querySelector("[data-runory-privacy]");
  const controls = document.querySelectorAll("[data-runory-privacy]");
  document.body.append(host);

  function render(open) {
    const zh = locale() === "zh";
    const granted = readChoice() === "granted";
    const blocked = navigator.globalPrivacyControl === true || paused;
    ui.querySelector("strong").textContent = zh ? "可选的分析 Cookie" : "Optional analytics cookies";
    ui.querySelector("p").textContent = zh
      ? "允许 Runory 使用 Google Analytics 了解页面访问和功能使用情况吗？你可以随时更改选择。"
      : "May Runory use Google Analytics to measure visits and feature use? You can change this choice anytime.";
    accept.textContent = granted ? (zh ? "保持开启" : "Keep enabled") : (zh ? "允许分析" : "Allow analytics");
    decline.textContent = granted ? (zh ? "关闭分析" : "Turn off analytics") : (zh ? "拒绝" : "Decline");
    fallback.textContent = zh ? "隐私设置" : "Privacy settings";
    fallback.className = cloud && /^\/m(\/|$)/.test(location.pathname) ? "field" : "";
    panel.hidden = !open || blocked;
    fallback.hidden = open || blocked || controls.length > 0;
    for (const control of controls) control.hidden = blocked;
  }

  window.runoryPrivacy = () => { render(true); decline.focus(); };
  for (const button of [...controls, fallback]) button.addEventListener("click", window.runoryPrivacy);
  function sync() {
    const choice = readChoice();
    if (choice === "granted") enable();
    else if (choice === "denied" || enabled) disable();
    render(!choice);
  }
  function choose(value) {
    try { localStorage.setItem(preference, value); } catch { disable(); render(false); return; }
    sync();
  }
  decline.addEventListener("click", () => choose("denied"));
  accept.addEventListener("click", () => choose("granted"));
  window.addEventListener("storage", event => {
    if (event.key === preference || event.key === null) sync();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) sync(); });
  sync();
})();
