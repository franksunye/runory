"""Offline GA4 acceptance against the built site. Run after build.py with Python Playwright."""
import json
import os
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

SITE = "https://getrunory.com"
CLOUD = "https://runory.vercel.app"
ROOT = Path(__file__).resolve().parent / "dist"
PRIVATE = "secret-customer"
# No Google code runs. This local stand-in verifies dynamic script and connection
# permissions, and simulates the cookies that must be removed on opt-out.
STUB = """
const id = new URL(document.currentScript.src).searchParams.get("id").slice(2);
document.cookie = "_ga=test; Path=/; Secure";
document.cookie = "_ga_" + id + "=test; Domain=" + location.hostname + "; Path=/; Secure";
const push = window.dataLayer.push.bind(window.dataLayer);
function observe(call) {
  if (call[0] !== "event") return;
  document.documentElement.dataset.testLastEvent = call[1];
  console.debug("test-event-" + call[1]);
}
window.dataLayer.forEach(observe);
window.dataLayer.push = call => {
  observe(call);
  return push(call);
};
fetch("https://www.google-analytics.com/g/collect?fixture=1", {mode:"no-cors", method:"POST"})
  .then(() => document.documentElement.dataset.testTagReady = "true");
"""


def launch(browser, width, *, gpc=False):
    context = browser.new_context(
        viewport={"width": width, "height": 932}, is_mobile=width < 768, has_touch=width < 768,
        offline=True, service_workers="block",
    )
    context.set_default_timeout(5000)
    # Leave the OS clipboard alone even when the visitor copies a brief.
    context.add_init_script("Object.defineProperty(navigator, 'clipboard', {value:{writeText:async()=>{}}})")
    if gpc:
        context.add_init_script("Object.defineProperty(navigator, 'globalPrivacyControl', {value:true})")
    tags, errors = [], []

    def respond(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname == "www.googletagmanager.com" and url.path == "/gtag/js":
            tags.append(parse_qs(url.query).get("id", [""])[0])
            if PRIVATE in req.url or PRIVATE in req.headers.get("referer", ""):
                errors.append("Leaked a URL parameter to Google")
            return route.fulfill(content_type="text/javascript", body=STUB)
        if req.url == "https://www.google-analytics.com/g/collect?fixture=1" and req.method == "POST":
            return route.fulfill(status=204)
        if url.hostname == "github.com" and url.path.startswith("/franksunye/runory/releases"):
            return route.fulfill(status=204)  # Keep the page while checking the click event.
        if req.method == "GET":
            if url.hostname == "runory.vercel.app" and req.is_navigation_request():
                return route.fulfill(content_type="text/html", body=(
                    '<html lang="en"><title>secret-customer</title>'
                    '<script defer src="/runory-analytics.js"></script><body>Cloud fixture</body></html>'
                ))
            path = (ROOT / url.path.lstrip("/")).resolve()
            if path.is_dir():
                path = path / "index.html"
            if ROOT in path.parents and path.is_file() and url.hostname in (
                "getrunory.com", "demo.getrunory.com", "preview.vercel.app", "runory.vercel.app"
            ):
                return route.fulfill(path=path)
        errors.append(req.url)
        route.abort()

    context.route("**/*", respond)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    return page, tags, errors


def queue(page):
    calls = page.evaluate("() => (window.dataLayer || []).map(call => Array.from(call))")
    raw = json.dumps(calls, default=str).lower()
    for marker in (PRIVATE, "starter=repair", "order-1042", "wo-1042", "northline", "maya chen", "pt-204"):
        assert marker not in raw, (marker, calls)
    return calls


def events(page, *names):
    expect(page.locator("html")).to_have_attribute("data-test-tag-ready", "true")
    expect(page.locator("html")).to_have_attribute("data-test-last-event", names[-1] if names else "page_view")
    calls = queue(page)
    sent = [call[1] for call in calls if call[0] == "event"]
    assert sent == ["page_view", *names], sent
    configs = [call for call in calls if call[0] == "config"]
    assert len(configs) == 1 and configs[0][2].get("send_page_view") is False, configs
    assert all(call[2]["send_to"] == configs[0][1] for call in calls if call[0] == "event")
    return [call[2] for call in calls if call[0] == "event"]


def check_routes(browser):
    """Catch missing instrumentation and stale path allowlists as the site grows."""
    page, tags, errors = launch(browser, 1440)
    urls = [SITE + "/" + f.parent.relative_to(ROOT).as_posix() + "/"
            for lang in ("en", "zh") for f in sorted((ROOT / lang).rglob("index.html"))]
    for index, url in enumerate(urls):
        page.goto(url + "?token=" + PRIVATE)
        if index == 0:
            page.locator("[data-runory-accept]").click()
        expect(page.locator("html")).to_have_attribute("data-test-tag-ready", "true")
        views = [call[2]["page_location"] for call in queue(page) if call[:2] == ["event", "page_view"]]
        assert views == [url], (url, views)
    assert len(tags) == len(urls) and len(set(tags)) == 1 and not errors, (tags, errors)
    page.context.close()
    print(f"Passed {len(urls)} localized routes")


def check_cloud_link(page, lang, source, *prior):
    href = f"{CLOUD}/{lang}/login?starter=repair"
    # Prevent navigation at the window after the document listener runs. Keep the
    # actual link and the event queue available for the rest of the journey.
    page.evaluate("window.addEventListener('click', e => e.preventDefault(), {once: true})")
    page.locator(f'a[href="{href}"]:visible').click()
    event = events(page, *prior, "cloud_click")[-1]
    assert event["page_location"] == f"{SITE}/{lang}/{source}/" and CLOUD not in json.dumps(event)


def check_site(browser, lang, width):
    page, tags, errors = launch(browser, width)
    base = f"{SITE}/{lang}/"
    accept = page.locator("[data-runory-accept]")
    decline = page.locator("[data-runory-decline]")
    settings = page.locator("[data-runory-privacy]:visible")
    page.goto(base)
    expect(accept).to_be_visible()
    expect(decline).to_be_visible()
    expect(decline).to_have_text("Decline" if lang == "en" else "拒绝")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not tags and not queue(page)
    decline.click()
    page.goto(base + "?token=" + PRIVATE, referer="https://www.google.com/search?q=" + PRIVATE)
    expect(accept).to_be_hidden()
    assert not tags and not queue(page)
    settings.click()
    accept.click()
    view, = events(page)
    assert view["page_location"] == base and view["page_referrer"] == "https://www.google.com/", view
    assert "traffic_type" not in view and "debug_mode" not in view
    assert len(tags) == 1 and re.fullmatch(r"G-[A-Z0-9]{10}", tags[0]), tags
    assert tags[0] != "G-RUNORY0000"
    assert not page.evaluate("window.runoryTrack('sign_up')")
    assert not page.evaluate("window.runoryTrack('secret-customer')")
    # The download link points to an installation guide, separate from a release page.
    page.locator('.closing a[href*="/releases/tag/"]').click()
    page.locator('.closing a[href*="/releases/download/"]').click()
    events(page, "view_release", "download_release")

    page.goto(base + "solutions/repair-job-management/")
    events(page, "view_solution")
    page.goto(base + "guides/assemble-repair-software-with-ai/")
    events(page, "view_guide")
    with page.expect_console_message(lambda m: m.text == "test-event-select_template"):
        page.locator('a[href$="repair-work-order/#evaluation-brief"]').click()
    events(page, "view_template")
    page.locator(".prompts article button").first.click()
    expect(page.locator('.prompts [role="status"]').first).to_have_text("Copied" if lang == "en" else "已复制指令")
    copied = events(page, "view_template", "copy_agent_prompt")[-1]
    assert copied["prompt_role"] == "owner", copied
    check_cloud_link(page, lang, "templates/repair-work-order", "view_template", "copy_agent_prompt")
    with page.expect_console_message(lambda m: m.text == "test-event-demo_click"):
        page.locator(f'.try-links a[href="/{lang}/demo/"]').click()
    events(page, "demo_start")

    def button(en, zh):
        return page.get_by_role("button", name=en if lang == "en" else zh, exact=True)

    button("Day", "日").click()
    button("Timeline", "时间线").click()
    page.get_by_text("WO-1042", exact=True).click()
    page.get_by_role("dialog").locator('a[href$="order-1042"]').click()
    expect(page.locator("main")).to_contain_text("PT-204")
    events(page, "demo_start", "demo_view_work_order")
    page.locator(f'a[href="/{lang}/demo/tour/"]:visible').click()
    events(page, "demo_tour_start")
    advance = page.locator("[data-next]:visible")
    advance.click()
    expect(advance).to_be_disabled()
    page.locator('[name="verified"]').check()
    advance.click()
    events(page, "demo_tour_start")
    advance.click()
    expect(page.locator("[data-panel]").last).to_be_visible()
    events(page, "demo_tour_start", "demo_complete")
    check_cloud_link(page, lang, "demo/tour", "demo_tour_start", "demo_complete")
    assert len(tags) == 6 and len(set(tags)) == 1, tags

    assert any(c["name"].startswith("_ga") for c in page.context.cookies())
    settings.click()
    decline.click()
    assert not any(c["name"].startswith("_ga") for c in page.context.cookies())
    page.reload()
    expect(accept).to_be_hidden()
    assert not queue(page) and len(tags) == 6, tags
    assert not errors, errors
    page.context.close()


def check_template_entry(browser):
    page, tags, errors = launch(browser, 430)
    start = CLOUD + "/en/login?starter=repair"
    page.goto(SITE + "/en/templates/repair-work-order/")
    page.locator(f'a[href="{start}"]:visible').click()
    expect(page).to_have_url(start)
    assert not tags and not queue(page)
    page.goto(SITE + "/en/templates/")
    page.locator("[data-runory-accept]").click()
    events(page)
    with page.expect_console_message(lambda m: m.text == "test-event-select_template"):
        page.locator('a[href="/en/templates/field-service-report/"]').first.click()
    events(page, "view_template")

    page.locator(".worksheet [data-copy]").click()
    expect(page.locator('.worksheet [role="status"]')).to_have_text("Blank form copied")
    events(page, "view_template", "copy_blank_form")
    page.evaluate("() => { window.print = () => undefined; }")
    page.locator(".worksheet [data-print]").click()
    events(page, "view_template", "copy_blank_form", "print_form_click")
    page.evaluate("() => { navigator.clipboard.writeText = async () => { throw Error('blocked'); }; }")
    page.locator(".worksheet [data-copy]").click()
    expect(page.locator('.worksheet [role="status"]')).to_have_text("Copy the selected fields manually.")

    # Keep a wrong locale, a lookalike host or any additional data out of the metric.
    page.evaluate("""urls => {
        const stop = event => event.preventDefault();
        window.addEventListener("click", stop);
        const link = document.body.appendChild(document.createElement("a"));
        for (const href of urls) { link.href = href; link.click(); }
        link.remove();
        window.removeEventListener("click", stop);
    }""", [start.replace("/en/", "/zh/"), start.replace(".app/", ".app.invalid/"),
           start + "&email=" + PRIVATE, start + "#" + PRIVATE, CLOUD + "/en/login"])
    events(page, "view_template", "copy_blank_form", "print_form_click")
    assert len(tags) == 2 and not errors, (tags, errors)
    page.context.close()


def check_deep_link(browser):
    page, tags, errors = launch(browser, 430)
    details = SITE + "/en/demo/#/w/acme/work-orders/order-"
    page.goto(details + "1042?dispatch=1", referer="https://chatgpt.com/c/secret-customer")
    expect(page.locator("main")).to_contain_text("PT-204")
    assert not tags and not queue(page)
    page.locator("[data-runory-accept]").click()
    view = events(page, "demo_start", "demo_view_work_order")[0]
    assert view["page_referrer"] == "https://chatgpt.com/"
    page.reload()
    events(page, "demo_start", "demo_view_work_order")
    page.goto(details + "999999")
    expect(page.locator("main")).not_to_contain_text("PT-204")
    events(page, "demo_start", "demo_view_work_order")
    page.locator("[data-runory-privacy]:visible").click()
    page.locator("[data-runory-decline]").click()
    assert not page.evaluate("window.runoryTrack('demo_start')")
    assert len(tags) == 2 and not errors, (tags, errors)
    page.context.close()


def check_isolation(browser):
    page, tags, errors = launch(browser, 430)
    for origin in ("https://demo.getrunory.com", "https://preview.vercel.app"):
        page.goto(origin + "/en/")
        assert not page.evaluate("typeof window.runoryTrack === 'function'")
        expect(page.locator("[data-runory-accept]")).to_have_count(0)
        assert not tags and not queue(page)
    page.goto(CLOUD + "/en/login?email=secret-customer@example.org#runory-analytics-check")
    page.locator("[data-runory-accept]").click()
    view, = events(page)
    assert view.get("traffic_type") == "internal" and view.get("debug_mode"), view
    page.evaluate("""() => {
        history.pushState({}, "", "/w/secret-customer/work-orders/order-1042?phone=secret-customer");
        window.runoryTrack("page_view");
        window.runoryTrack("page_view");
        window.runoryTrack("workspace_created", {customer: "secret-customer"});
    }""")
    events(page, "page_view", "workspace_created")
    page.evaluate("""() => {
        history.pushState({}, "", "/w/secret-customer/billing");
        window.runoryTrack("page_view");
    }""")
    assert not page.evaluate("window.runoryTrack('workspace_created')")
    events(page, "page_view", "workspace_created")
    page.goto(CLOUD + "/admin")
    assert not queue(page)
    assert not errors and len(tags) == 1, (errors, tags)
    page.context.close()

    page, tags, errors = launch(browser, 430, gpc=True)
    page.goto(SITE + "/en/")
    expect(page.locator("[data-runory-accept]")).to_be_hidden()
    assert not tags and not queue(page) and not errors
    page.context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for locale in ("en", "zh"):
            for screen in (390, 430, 1440):
                check_site(chromium, locale, screen)
                print(f"Passed {locale} at {screen}px")
        check_template_entry(chromium)
        check_deep_link(chromium)
        check_isolation(chromium)
        check_routes(chromium)
        chromium.close()
        print("Passed GA4 consent, isolation, event and redaction checks with all traffic intercepted.")
