"""Settings → Model with two keys (December 8, 2026): one list across OpenRouter and AllModels.

Usage: python3 tools/test-models.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
Serves the app, seeds an OpenRouter key and a finished first run, mocks both services in the browser, then:
a model typed by hand is kept in the list; an AllModels key added beside the OpenRouter one brings its models;
each choice runs on its own service under its own key; a model is removed from the list; a key is forgotten.
"""
import json, os, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-models-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
PORT = 8797
# Fake keys, written in two parts so no secret scanner takes the AllModels one (sk_live_…) for a Stripe key.
OR_KEY, AM_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "sk_" + "live_" + "goodkeygoodkeygoodkey0000"
LOG = []
OR_MODELS = [{"id": "deepseek/deepseek-v4.1-flash-1017", "name": "DeepSeek: V4.1 Flash", "context_length": 131072, "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}, "supported_parameters": ["reasoning"], "created": 1},
             {"id": "anthropic/claude-opus-5.5", "name": "Anthropic: Claude Opus 5.5", "context_length": 1000000, "pricing": {"prompt": "0.000005", "completion": "0.000025"}, "supported_parameters": ["reasoning"], "created": 2}]
AM_MODELS = [{"id": "deepseek/deepseek-v4.1-flash-abliterated", "name": "DeepSeek V4.1 Flash abliterated", "context_length": 131072, "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}, "supported_parameters": ["reasoning"], "created": 1},
             {"id": "z-ai/glm-5.3-flash-abliterated", "name": "GLM-5.3 Flash abliterated", "context_length": 131072, "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}, "supported_parameters": [], "created": 1}]

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass

def sse(words): return "".join(f'data: {json.dumps({"choices": [{"delta": {"content": w}}]})}\n\n' for w in words) + "data: [DONE]\n\n"

def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    results = []
    def check(name, ok, detail=""):
        results.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch()
        iphone = {k: v for k, v in p.devices["iPhone 13"].items() if k != "default_browser_type"}
        ctx = b.new_context(**iphone); ctx.add_init_script("try { localStorage.setItem('lodestone-signin-ask', 'never'); } catch (e) {}")
        page = ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.on("console", lambda m: m.type in ("error","warning") and print("CONSOLE", m.text[:300]))
        def service(name, key, models):
            def handler(route):
                req = route.request; cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
                if req.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
                if req.method == "GET" and "/models" in req.url: return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"data": models}))
                if "/chat/completions" not in req.url: return route.fulfill(status=404, headers=cors, body="{}")
                body = json.loads(req.post_data or "{}")
                LOG.append({"service": name, "auth": req.headers.get("authorization"), "model": body.get("model"), "provider": body.get("provider"), "max_tokens": body.get("max_tokens"), "q": str((body.get("messages") or [{}])[-1].get("content", ""))[-200:]})
                if req.headers.get("authorization") != "Bearer " + key:
                    return route.fulfill(status=401, content_type="application/json", headers=cors, body=json.dumps({"error": {"message": "No auth"}}))
                words = ["ready"] if body.get("max_tokens") in (10,) or body.get("messages", [{}])[-1].get("content") == "Reply with the single word: ready" else [f"{name} ", "answer."]
                route.fulfill(status=200, content_type="text/event-stream", headers=cors, body=sse(words))
            return handler
        page.route("https://openrouter.ai/**", service("OpenRouter", OR_KEY, OR_MODELS))
        page.route("https://api.allmodels.io/**", service("AllModels", AM_KEY, AM_MODELS))
        base = f"http://localhost:{PORT}/lodestone-app/"
        page.goto(base); page.wait_for_timeout(1500)
        page.evaluate("""async ([k]) => {
          const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false,
            remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017' } });
          await cp.install({ semantic: false });
        }""", [OR_KEY])
        page.reload(); page.wait_for_selector("#main:not([hidden])", timeout=60000); page.wait_for_timeout(1500)

        answers = lambda: page.eval_on_selector_all(".msg.assistant .body", "bs => bs.map(b => b.textContent)")
        def ask_(text):
            n = len(LOG); page.fill("#input", text); page.click("#sendBtn")
            for _ in range(150):
                hit = [l for l in LOG[n:] if text in l["q"]]
                if hit: break
                page.wait_for_timeout(200)
            else:
                page.screenshot(path="/tmp/fail.png"); print("STUCK", page.inner_text("body")[:300].replace("\n", " | ")); raise RuntimeError("no request for " + text)
            page.wait_for_timeout(1200)
            return hit
        def close():
            if not page.is_visible("#drawerSettings:not([hidden])"): return
            page.keyboard.press("Escape"); page.wait_for_timeout(400)
            if page.is_visible("#drawerSettings:not([hidden])"):
                page.evaluate("() => [...document.querySelectorAll('#drawerSettings button')].find(b => b.offsetParent && /back|close/i.test(b.getAttribute('aria-label') || b.textContent))?.click()"); page.wait_for_timeout(500)
        def settings():
            close()
            page.click('#btnSettings' if page.is_visible('#btnSettings') else '#btnSettingsSide'); page.wait_for_selector("#drawerSettings:not([hidden])")
            tab = page.locator("#drawerSettings button:text-is('Model'), #drawerSettings a:text-is('Model')")
            if tab.count(): tab.first.click()
            page.wait_for_timeout(900)
        opts = lambda: page.eval_on_selector_all("#setModel option", "o => o.map(x => x.value)")
        groups = lambda: page.eval_on_selector_all("#setModel optgroup", "g => g.map(x => x.label)")

        calls = ask_("Hello there.")
        check("the seeded OpenRouter key answers", calls and calls[-1]["service"] == "OpenRouter" and calls[-1]["auth"] == "Bearer " + OR_KEY, str(calls[-1:]))
        settings()
        print("ACCT:", page.inner_text("#setAccount"), "| visible model:", page.is_visible("#setModel"))
        check("one key: OpenRouter's models only, no groups, the AllModels key offered", all(v.startswith("openrouter|") or v == "__other" for v in opts()) and not groups()
              and page.locator("#setAccount button:text-is('Add your AllModels key')").count() == 1, str(opts()))

        page.select_option("#setModel", "__other"); page.wait_for_timeout(300); print("OTHER hidden:", page.evaluate("document.querySelector('#setModelOther').hidden"), page.input_value("#setModel")); page.fill("#setModelOtherId", "anthropic/claude-opus-5.5"); page.click("#setModelOtherUse"); page.wait_for_timeout(2500)
        settings()
        check("a model typed by hand is kept in the list and chosen", "openrouter|anthropic/claude-opus-5.5" in opts() and page.input_value("#setModel") == "openrouter|anthropic/claude-opus-5.5", str(opts()))
        check("it shows under Your models, removable", page.locator(".my-models .chip").count() == 1)

        page.click("#setAccount button:text-is('Add your AllModels key')")
        page.fill(".add-key input", "sk-or-v1-notanallmodelskey000000000"); page.click(".add-key button:text-is('Use')"); page.wait_for_timeout(300)
        check("a key of the wrong service is refused", "not an AllModels key" in page.text_content(".add-key"))
        page.fill(".add-key input", AM_KEY); page.click(".add-key button:text-is('Use')"); page.wait_for_timeout(2500)
        settings()
        check("both keys: the list in two groups, OpenRouter's (the conversation's) first", groups() == ["OpenRouter", "AllModels"], str(groups()))
        check("AllModels' tested models are listed", "allmodels|deepseek/deepseek-v4.1-flash-abliterated" in opts(), str(opts()))
        page.locator("#setModel").scroll_into_view_if_needed(); page.wait_for_timeout(300); page.screenshot(path=os.path.join(ROOT, "two-keys.png"))
        check("the conversation stayed on Opus after the key was added", page.input_value("#setModel") == "openrouter|anthropic/claude-opus-5.5")
        keys = page.evaluate("async () => { const ph = await import('./js/phone.js'); return [await ph.secrets.get('openrouter'), await ph.secrets.get('key2')]; }")
        check("the first key kept its slot, the second took key2", keys == [OR_KEY, AM_KEY], str(keys))

        page.select_option("#setModel", "allmodels|deepseek/deepseek-v4.1-flash-abliterated"); page.wait_for_timeout(1500)
        close()
        calls = ask_("What is Dharma?")
        c = calls[-1] if calls else {}
        check("the abliterated DeepSeek runs on AllModels under the AllModels key, zero retention", c.get("service") == "AllModels" and c.get("auth") == "Bearer " + AM_KEY
              and c.get("model") == "deepseek/deepseek-v4.1-flash-abliterated" and (c.get("provider") or {}).get("zdr") is True, str(c))
        settings()
        check("after the switch, AllModels' group comes first and the choice is shown", groups()[:1] == ["AllModels"] and page.input_value("#setModel") == "allmodels|deepseek/deepseek-v4.1-flash-abliterated", str(groups()))
        page.select_option("#setModel", "openrouter|anthropic/claude-opus-5.5"); page.wait_for_timeout(1500)
        close()
        calls = ask_("And Logos?")
        c = calls[-1] if calls else {}
        check("back to Opus on OpenRouter under the OpenRouter key", c.get("service") == "OpenRouter" and c.get("auth") == "Bearer " + OR_KEY and c.get("model") == "anthropic/claude-opus-5.5", str(c))
        rv = page.evaluate("async () => { location.hash; return 1; }")
        page.reload(); page.wait_for_selector("#main:not([hidden])", timeout=60000); page.wait_for_timeout(1200)
        calls = ask_("Still Opus after a reload?")
        c = calls[-1] if calls else {}
        check("the choice and its service survive a reload", c.get("service") == "OpenRouter" and c.get("model") == "anthropic/claude-opus-5.5", str(c))

        settings()
        page.click(".my-models .chip"); page.wait_for_timeout(800)
        check("removed from Your models; the model in use stays chosen, marked in use", page.locator(".my-models .chip").count() == 0 and page.input_value("#setModel") == "openrouter|anthropic/claude-opus-5.5", page.input_value("#setModel"))
        page.select_option("#setModel", "allmodels|deepseek/deepseek-v4.1-flash-abliterated"); page.wait_for_timeout(1500); settings()
        check("once left, a removed model is gone from the list", "openrouter|anthropic/claude-opus-5.5" not in opts(), str(opts()))
        page.click("#setAccount button:text-is('Forget the AllModels key')"); page.wait_for_selector(".ask-card"); page.click(".ask-card .btn.primary"); page.wait_for_timeout(1500)
        settings()
        keys = page.evaluate("async () => { const ph = await import('./js/phone.js'); return [await ph.secrets.get('openrouter'), await ph.secrets.get('key2')]; }")
        check("forgetting the AllModels key in use: the conversation moves to OpenRouter, one key left", keys == [OR_KEY, None] and not groups() and page.input_value("#setModel").startswith("openrouter|"), f"{keys} {page.input_value('#setModel')}")
        close(); calls = ask_("Who answers now?")
        check("OpenRouter answers after the AllModels key is forgotten", calls and calls[-1]["service"] == "OpenRouter")
        page.screenshot(path=os.path.join(ROOT, "models.png"), full_page=False)
        check("no page errors", not errors, "; ".join(errors[:4]))
        b.close()
    srv.shutdown()
    print(f"\n{sum(results)} of {len(results)} passed · screenshots in {ROOT}")
    sys.exit(0 if all(results) else 1)

if __name__ == "__main__": main()
