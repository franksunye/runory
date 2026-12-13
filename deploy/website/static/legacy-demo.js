// The archived Next.js app adds its route announcer after hydration.
// Even the window load event can fire before React owns the header.
(() => {
  function showDemo() {
    if (document.getElementById("legacy-mobile-demo") || !document.querySelector("next-route-announcer")) return;
    const menu = document.querySelector('header button[aria-controls="mobile-marketing-navigation"]');
    if (!menu) return;
    const zh = location.pathname.startsWith("/zh/");
    const path = zh ? "/zh/demo/" : "/en/demo/";
    const header = menu.parentElement;
    const preview = header.querySelector('a[href^="https://github.com/franksunye/runory/releases/"]');
    if (!preview) return;
    const button = document.createElement("a");
    button.href = path;
    button.textContent = zh ? "产品演示" : "Demo";
    button.className = "inline-flex min-h-10 items-center rounded-full bg-neutral-950 px-4 text-sm font-semibold text-white";
    preview.className = "inline-flex min-h-10 items-center text-sm font-medium text-neutral-700";
    preview.firstChild.textContent = zh ? "自托管预览" : "Self-hosted preview";
    preview.after(button);
    const mobile = button.cloneNode(true);
    mobile.id = "legacy-mobile-demo";
    mobile.classList.add("ml-auto", "lg:hidden");
    menu.before(mobile);
  }

  // Client-side navigation can replace the entire header.
  new MutationObserver(showDemo).observe(document.body, { childList: true, subtree: true });
  showDemo();
})();
