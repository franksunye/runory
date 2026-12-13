"""Optional release smoke test with Python Playwright and Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import threading

from playwright.sync_api import sync_playwright, expect


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(browser, base, lang, width):
    context = browser.new_context(viewport={"width": width, "height": 932})
    # The URL wins even if another workspace left a different preference.
    context.add_cookies([{"name": "runory_locale", "url": base, "value": "zh" if lang == "en" else "en"}])
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: errors.append(req.url) if (
        req.method != "GET" or not req.url.startswith(base + "/")
        or req.resource_type not in ("document", "stylesheet", "script", "image")
    ) else None)
    page.on("response", lambda res: errors.append(res.url) if res.status >= 400 else None)
    def button(en, zh):
        return page.get_by_role("button", name=en if lang == "en" else zh, exact=True)

    def navigate(section):
        if width < 768:
            button("Open navigation", "打开导航").click()
        page.locator(f'nav a[href="#/w/acme/{section}"]:visible').click()

    url = f"{base}/{lang}/demo/"
    page.goto(url)
    expect(button("Calendar", "日历")).to_have_attribute("aria-pressed", "true")
    expect(button("Week", "周")).to_have_attribute("aria-pressed", "true")
    button("Day", "日").click()
    button("Resource", "资源").click()
    expect(page.locator("main time")).to_have_count(9)
    expect(page.locator("main img")).to_have_count(3)
    page.locator("main select").first.select_option(label="David Park")
    expect(page.locator("main time")).to_have_count(3)
    button("Timeline", "时间线").click()
    appointment = page.get_by_text("WO-1042", exact=True)
    appointment.click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_contain_text("Northline")
    dialog.locator('a[href$="order-1042"]').click()
    main = page.locator("main")
    expect(main).to_contain_text("PT-204")
    expect(main.locator('a[href$="customer-1"]')).to_have_text("Northline Property Services")
    navigate("companies")
    page.get_by_role("searchbox").fill("Northline Property")
    main.locator('a[href$="customer-1"]:visible').first.click()
    expect(main.locator('a[href$="order-1042"]:visible').first).to_be_visible()
    navigate("dashboard")
    expect(main).to_contain_text("337")
    expect(main).to_contain_text("David Park")
    expect(main.locator("button.app-button-secondary")).to_have_count(0)
    page.goto(url + "#/w/acme/work-orders/order-1042?dispatch=1")
    expect(main).to_contain_text("PT-204")
    expect(main.locator("input, textarea")).to_have_count(0)
    button("Reset", "重置").click()
    expect(button("Week", "周")).to_have_attribute("aria-pressed", "true")
    assert page.evaluate("!localStorage.length && !sessionStorage.length")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1] / "dist"
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=root)) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for locale in ("en", "zh"):
            for screen in (390, 430, 1440):
                check(chromium, f"http://127.0.0.1:{server.server_port}", locale, screen)
        chromium.close()
        server.shutdown()
        print("Read-only viewer passed in both languages at 390, 430 and 1440px.")
