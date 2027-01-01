"""Guest-only navigation check. Run with an explicit staging or public app root.

    python tests/browser/navigation_smoke.py https://besrah.example/

Use visible controls and verify the mounted view. Hash changes do not route this app.
Do not reuse a real account, enable location, or print cookies, response bodies or queries.
"""
from urllib.parse import urlsplit


def check_navigation(browser, root, widths=(320, 390)):
    parsed = urlsplit(root)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment):
        raise ValueError("Provide the application root without credentials, query or fragment")
    for width in widths:
        context = browser.new_context(has_touch=True, viewport={"width": width, "height": 800},
                                      service_workers="block", permissions=[])
        try:
            page = context.new_page()
            page.set_default_timeout(10000)
            errors = []
            page.on("pageerror", lambda error: errors.append(type(error).__name__))
            # Keep CI focused on the local application even when the map has external tile layers.
            if parsed.hostname in ("127.0.0.1", "localhost", "::1"):
                page.route("**/*", lambda route: route.continue_()
                           if urlsplit(route.request.url).netloc == parsed.netloc else route.abort())
            page.goto(root, wait_until="domcontentloaded")
            page.locator("#boot").wait_for(state="detached")

            def verify(view, marker):
                mounted = page.locator(f"#panel .view--{view}:visible")
                mounted.locator(marker).first.wait_for()
                actual = page.locator("#panel .view:visible").evaluate_all(
                    "(els) => els.map(el => el.dataset.view || (el.classList.contains('view--home') ? 'home' : '?'))")
                if actual != [view]:
                    raise AssertionError((width, view, actual))
                overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                if overflow > 1 or errors:
                    raise AssertionError((width, view, overflow, errors))
                print(f"PASS: guest {width}px {view}, overflow={overflow}")

            def home():
                page.locator('#nav > button[data-view="home"]').tap()
                verify("home", ".sv-tile")

            verify("home", ".sv-tile")
            for service, view, marker in (("food", "food", "input[type=search]"),
                                          ("pay", "shop", "input[type=search]"),
                                          ("besrah", "trip", ".tp-head")):
                page.locator(f'#panel .sv-tile[data-service="{service}"]').tap()
                verify(view, marker)
                home()
            page.locator('#nav > button[data-view="profile"]').tap()
            verify("profile", "#pf-acc")
            page.locator('#panel .view--profile #pf-wallet').wait_for()
            home()
        finally:
            context.close()


if __name__ == "__main__":
    import argparse
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            check_navigation(browser, parser.parse_args().root)
        finally:
            browser.close()
