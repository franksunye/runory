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
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: errors.append(req.url) if (
        req.method != "GET" or not req.url.startswith(base + "/")
        or req.resource_type not in ("document", "stylesheet", "script", "image")
    ) else None)
    page.on("response", lambda res: errors.append(res.url) if res.status >= 400 else None)
    page.goto(f"{base}/{lang}/demo/")
    expect(page.locator("main time")).to_have_count(9)
    expect(page.locator("main img")).to_have_count(3)
    search = page.get_by_role("searchbox")
    search.fill("WO-1042")
    expect(page.locator("main time")).to_have_count(1)
    appointment = page.locator("button").filter(has_text="WO-1042")
    appointment.click()
    expect(page.get_by_role("dialog")).to_contain_text("PT-204")
    page.locator(".customer-link").click()
    expect(page.locator("dialog .orders")).to_contain_text("Northline")
    page.keyboard.press("Escape")
    expect(appointment).to_be_focused()
    search.fill("unmatched")
    page.locator(".empty button").click()
    expect(search).to_have_value("")
    page.locator(".filters select").first.select_option(label="David Park")
    page.locator(".period button").nth(1).click()
    page.locator("table thead button").first.click()
    expect(page.locator(".filters select").first).to_have_value("david-park")
    page.locator("aside nav button").last.click()
    expect(page.locator(".bars div")).to_have_count(30)
    page.locator(".banner button").click()
    expect(page.locator("main time")).to_have_count(9)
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
