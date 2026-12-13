// The shared tag owns consent, page views and all outgoing fields. Never send
// a clicked URL, a search/filter term, a hash or the contents of a record.
(() => {
  const path = location.pathname.replace(/^\/(?:en|zh)\//, "");
  const view = /^solutions\/[^/]+\/$/.test(path) ? "view_solution"
    : /^templates\/[^/]+\/$/.test(path) ? "view_template"
    : /^guides\/[^/]+\/$/.test(path) ? "view_guide"
    : path === "demo/tour/" ? "demo_tour_start" : null;
  if (view) {
    window.addEventListener("runory:analytics-enabled", () => {
      window.runoryTrack?.(view);
    }, { once: true });
  }

  document.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (!link || event.defaultPrevented || link.hreflang) return;
    if (link.origin === location.origin && link.pathname !== location.pathname) {
      if (/^\/(?:en|zh)\/demo\/$/.test(link.pathname) && path !== "demo/") {
        window.runoryTrack?.("demo_click");
      } else if (/^\/(?:en|zh)\/templates\/[^/]+\/$/.test(link.pathname)) {
        window.runoryTrack?.("select_template");
      }
    } else if (link.origin === "https://github.com") {
      if (/^\/franksunye\/runory\/releases\/download\/[^/]+\/[^/]+$/.test(link.pathname)) {
        window.runoryTrack?.("download_release");
      } else if (/^\/franksunye\/runory\/releases(?:\/tag\/[^/]+)?\/?$/.test(link.pathname)) {
        window.runoryTrack?.("view_release");
      }
    }
  });
})();
