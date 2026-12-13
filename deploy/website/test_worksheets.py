"""Optional offline browser check for the public template collection and forms."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from repairs import ORIGIN, PATHS
from worksheets import FIELDS


def check(browser, lang, width, js=True):
    context = browser.new_context(
        viewport={"width": width, "height": 932}, offline=True,
        java_script_enabled=js, service_workers="block",
        reduced_motion="no-preference" if js else "reduce",
    )
    # Keep both the actual clipboard and printer untouched.
    context.add_init_script("""
      window.print = () => { window.testPrint = true };
      Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => {
        if (window.blockCopy) throw Error('permission denied');
        window.testCopy = text;
      }}});
    """)
    root = Path(__file__).resolve().parent / "dist"
    errors = []

    def serve(route):
        url = urlsplit(route.request.url)
        path = (root / url.path.lstrip("/")).resolve()
        if path.is_dir():
            path = path / "index.html"
        if url.hostname == "getrunory.com" and root in path.parents and path.is_file():
            return route.fulfill(path=path)
        errors.append(route.request.url)
        route.abort()

    context.route("**/*", serve)
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    base = f"{ORIGIN}/{lang}/"
    page.goto(base + "resources/")
    if js:
        page.locator("[data-runory-decline]").click()
    page.locator(f'main a[href="/{lang}/templates/"]').click()
    expect(page).to_have_url(base + "templates/")
    for key, fields in FIELDS.items():
        page.locator(f'.sheet-list a[href="/{lang}/{PATHS[key]}/"]').click()
        expect(page).to_have_url(base + PATHS[key] + "/")
        page.locator('main a[href="#blank"]').click()
        expect(page).to_have_url(base + PATHS[key] + "/#blank")
        expect(page.locator("#worksheet-title")).to_be_in_viewport()
        rows = page.locator("#worksheet-fields")
        labels = [pair[0 if lang == "en" else 1] for pair in fields]
        expect(rows.locator("li")).to_have_text(labels)
        if js:
            expect(rows).to_be_hidden()
            page.locator("[data-copy]").click()
            expect(page.locator(".worksheet [role=status]")).to_have_text("Blank form copied" if lang == "en" else "已复制空白表")
            copied = page.evaluate("window.testCopy")
            assert all(label in copied for label in labels)
            assert all(word not in copied for word in ("David", "Northline", "Pat", "小林", "WO–004"))
            page.locator("[data-print]").click()
            assert page.evaluate("window.testPrint")
            page.emulate_media(media="print")
            expect(rows).to_be_visible()
            expect(page.locator(".lead")).to_be_hidden()
            expect(page.locator(".site-header")).to_be_hidden()
            page.emulate_media(media="screen")
            page.locator("[data-fields]").click()
            expect(rows).to_be_visible()
            page.locator("[data-fields]").click()
            expect(rows).to_be_hidden()
            page.evaluate("window.blockCopy = true")
            page.locator("[data-copy]").click()
            expect(rows).to_be_visible()
            assert labels[-1] in page.evaluate("window.getSelection().toString()")
        else:
            expect(rows).to_be_visible()
            expect(page.locator(".worksheet button").first).to_be_hidden()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator(f'footer a[href="/{lang}/templates/"]').click()
        expect(page).to_have_url(base + "templates/")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    context.close()
    print(f"Passed {lang} forms at {width}px, JavaScript {js}")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for language in ("en", "zh"):
            for screen in (390, 430, 1440):
                check(browser, language, screen)
            check(browser, language, 430, js=False)
        browser.close()
