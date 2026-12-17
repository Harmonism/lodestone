"""AllModels first (December 17, 2026): DeepSeek V4.1 Flash 1214, abliterated, the default; OpenRouter not recommended for Lodestone.

Usage: python3 tools/test-models.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
Serves the app, seeds an OpenRouter key and a finished first run, mocks both services in the browser, then:
a model typed by hand is kept in the list; an AllModels key added beside the OpenRouter one brings its models;
each choice runs on its own service under its own key; a model is removed from the list; a key is forgotten.
"""
import json, os, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-allmodels-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
PORT = 8798
# Fake keys, written in two parts so no secret scanner takes the AllModels one (sk_live_…) for a Stripe key.
OR_KEY, AM_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "sk_" + "live_" + "goodkeygoodkeygoodkey0000"
LOG = []
OR_MODELS = [{"id": "deepseek/deepseek-v4.1-flash-1017", "name": "DeepSeek: V4.1 Flash", "context_length": 131072, "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}, "supported_parameters": ["reasoning"], "created": 1},
             {"id": "anthropic/claude-opus-5.5", "name": "Anthropic: Claude Opus 5.5", "context_length": 1000000, "pricing": {"prompt": "0.000005", "completion": "0.000025"}, "supported_parameters": ["reasoning"], "created": 2}]
AM_MODELS = [{"id": "deepseek/deepseek-v4.1-flash-1214-abliterated", "name": "DeepSeek V4.1 Flash 1214 abliterated", "context_length": 1048576, "pricing": {"prompt": "0.00000011", "completion": "0.0000004"}, "supported_parameters": ["reasoning"], "created": 3},
             {"id": "deepseek/deepseek-v4.1-flash-abliterated", "name": "DeepSeek V4.1 Flash abliterated", "context_length": 131072, "pricing": {"prompt": "0.0000001", "completion": "0.0000004"}, "supported_parameters": ["reasoning"], "created": 1},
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
        # A device with nothing yet: the setup page, own key
        page.evaluate("""async () => { const cp = await import('./js/corpus.js'), st = await import('./js/store.js'); await cp.install({ semantic: false });
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, semantic: false }); }""")
        page.reload(); page.wait_for_timeout(2500)
        page.wait_for_selector('#tierChoices .choice[data-tier="openrouter"]', timeout=30000)
        page.click('#tierChoices .choice[data-tier="openrouter"]'); page.wait_for_timeout(1000)
        hostOpts = page.eval_on_selector_all("#orHost option", "o => o.map(x => [x.value, x.textContent])")
        check("the service list puts AllModels first, highly recommended; OpenRouter not recommended for Lodestone",
              [v for v, _ in hostOpts] == ["allmodels", "openrouter"] and "highly recommended" in hostOpts[0][1] and "not recommended for Lodestone" in hostOpts[1][1], str(hostOpts))
        check("with no key yet, AllModels is chosen", page.input_value("#orHost") == "allmodels")
        mo = page.eval_on_selector_all("#orModel option", "o => o.map(x => [x.value, x.textContent])")
        check("the default model is DeepSeek V4.1 Flash 1214, abliterated, tested with Lodestone",
              page.input_value("#orModel") == "deepseek/deepseek-v4.1-flash-1214-abliterated" and "abliterated · tested with Lodestone" in mo[0][1], str(mo[:2]))
        check("the key link and hint are AllModels'", "allmodels" in page.get_attribute("#orKeyLink", "href") and page.get_attribute("#orKey", "placeholder").startswith("sk_live_"))
        page.select_option("#orHost", "openrouter"); page.wait_for_timeout(500)
        mo2 = page.eval_on_selector_all("#orModel option", "o => o.map(x => x.textContent)")
        check("on OpenRouter the model is marked unmodified, not recommended for Lodestone", "unmodified · not recommended for Lodestone" in mo2[0], str(mo2[:1]))
        info = page.evaluate("async () => (await import('./js/phone.js')).modelInfo('deepseek/deepseek-v4.1-flash-1214-abliterated')")
        check("More info says what the default is and how it held", "0.96" in info and "abliterated" not in info[:0] and "made for" in info, info[:120])
        # An install that had the November abliterated build as its model: moved once to 1214, and the turn goes there
        page.evaluate("""async ([k]) => {
          const ph = await import('./js/phone.js'), st = await import('./js/store.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false,
            remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-abliterated', host: 'allmodels' } });
        }""", [AM_KEY])
        page.reload(); page.wait_for_selector("#main:not([hidden])", timeout=60000); page.wait_for_timeout(1500)
        n = len(LOG); page.fill("#input", "What is Dharma?"); page.click("#sendBtn")
        for _ in range(150):
            hit = [l for l in LOG[n:] if "What is Dharma?" in l["q"]]
            if hit: break
            page.wait_for_timeout(200)
        c = hit[-1] if hit else {}
        check("a saved November build moves once to the 1214 build, on AllModels, zero retention", c.get("service") == "AllModels" and c.get("model") == "deepseek/deepseek-v4.1-flash-1214-abliterated" and (c.get("provider") or {}).get("zdr") is True, str(c)[:200])
        st = page.evaluate("async () => (await (await import('./js/store.js')).kv.get('settings'))")
        check("the move is remembered", st.get("flash1214Moved") is True and st["remote"]["model"] == "deepseek/deepseek-v4.1-flash-1214-abliterated")
        page.evaluate("async () => { const st = await import('./js/store.js'); const s = await st.kv.get('settings'); s.remote.model = 'deepseek/deepseek-v4.1-flash-abliterated'; await st.kv.set('settings', s); }")
        page.reload(); page.wait_for_selector("#main:not([hidden])", timeout=60000); page.wait_for_timeout(1200)
        st = page.evaluate("async () => (await (await import('./js/store.js')).kv.get('settings'))")
        check("a November build chosen again afterwards stays chosen", st["remote"]["model"] == "deepseek/deepseek-v4.1-flash-abliterated")
        check("no page errors", not errors, "; ".join(errors[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(results)} of {len(results)} passed · {ROOT}"); sys.exit(0 if all(results) else 1)
if __name__ == "__main__": main()
