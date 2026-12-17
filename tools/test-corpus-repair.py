"""A broken copy of the meaning-search vectors on a phone (December 16, 2026): Lodestone starts, and downloads them again."""
import base64, json, os, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-repair-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
OR_KEY, XAI_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "xai-" + "goodkeygoodkeygoodkeygoodkey"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8797), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    res = []
    def check(n, ok, d=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d else ""), flush=True)
    WS = {"sent": [], "ws": None, "protos": None}
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
        ctx = b.new_context(**{k: v for k, v in p.devices["iPhone 13"].items() if k != "default_browser_type"}, permissions=["microphone"])
        ctx.add_init_script("try { localStorage.setItem('lodestone-signin-ask', 'never'); } catch (e) {}")
        ctx.add_init_script("""window.__wake = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async t => { const l = { type: t, released: false, release: async () => { l.released = true; window.__wake.push('release'); }, addEventListener() {} }; window.__wake.push('request:' + t); return l; } } });""")
        pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
        def xai(route):
            r = route.request
            if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
            WS["secret_auth"] = r.headers.get("authorization")
            route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"value": "eph_live_1", "expires_at": int(time.time()) + 300}))
        pg.route("https://api.x.ai/**", xai)
        def orh(route):
            r = route.request
            if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
            if "/models" in r.url: return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"data": []}))
            body = json.loads(r.post_data or "{}"); WS.setdefault("or", []).append(body)
            sse = "".join(f'data: {json.dumps({"choices": [{"delta": {"content": w}}]})}\n\n' for w in ["I am here with you. ", "Are you safe right now?"]) + "data: [DONE]\n\n"
            route.fulfill(status=200, content_type="text/event-stream", headers=cors, body=sse)
        pg.route("https://openrouter.ai/**", orh)
        def on_ws(ws):
            WS["ws"] = ws
            def msg(m):
                if isinstance(m, bytes): WS["bin"] = WS.get("bin", 0) + 1; return
                j = json.loads(m); WS["sent"].append(j)
                if j.get("type") == "session.update": ws.send(json.dumps({"type": "session.updated", "session": {}}))
            ws.on_message(msg)
        pg.route_web_socket("wss://api.x.ai/v1/realtime**", on_ws)
        pg.goto("http://localhost:8797/lodestone-app/"); pg.wait_for_timeout(1200)
        pg.evaluate("""async ([k]) => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: true, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } });
          await cp.install({ semantic: true }); }""", [OR_KEY])
        full = pg.evaluate("async () => { const c = await caches.open('lodestone-corpus-v1'); const ks = await c.keys(); const r = await c.match(ks.find(k => k.url.endsWith('embeddings.bin'))); return (await r.arrayBuffer()).byteLength; }")
        # the phone's state: a description of the new vectors over a shorter, older copy
        pg.evaluate("async () => { const c = await caches.open('lodestone-corpus-v1'); const ks = await c.keys(); const k = ks.find(k => k.url.endsWith('embeddings.bin')); const r = await c.match(k); const b = new Uint8Array(await r.arrayBuffer()); await c.put(k, new Response(b.slice(0, b.length - 154400))); }")
        pg.reload(); pg.wait_for_timeout(4000)
        fatal = pg.evaluate("[...document.querySelectorAll('*')].some(e => /could not start/i.test(e.childElementCount ? '' : e.textContent || ''))")
        shown = pg.evaluate("!!document.querySelector('#main:not([hidden])')")
        check("a broken copy of the vectors no longer stops Lodestone from starting", not fatal and shown, f"fatal={fatal} shown={shown}")
        for _ in range(40):
            n = pg.evaluate("async () => { const c = await caches.open('lodestone-corpus-v1'); const ks = await c.keys(); const k = ks.find(k => k.url.endsWith('embeddings.bin')); if (!k) return -1; return (await (await c.match(k)).arrayBuffer()).byteLength; }")
            if n == full: break
            pg.wait_for_timeout(500)
        check("the vectors are downloaded again, whole, in the background", n == full, f"{n} of {full}")
        diag = pg.evaluate("Object.keys(localStorage).filter(k => /diag/i.test(k)).map(k => localStorage.getItem(k)).join(' ')")
        check("noted in Diagnostics", "vectors downloaded again after a broken copy" in diag)
        # a truncated download is refused before anything is written
        def trunc(route):
            r = route.fetch(); body = r.body()
            route.fulfill(status=200, body=body[: len(body) // 2], headers={"content-type": "application/octet-stream"})
        pg.route("**/corpus/embeddings.bin", trunc)
        ok_ = pg.evaluate("async () => { const cp = await import('./js/corpus.js'); const r = await cp.install({ semantic: true }); const l = await cp.load(); return { sem: r.semantic, emb: !!l.embeddings }; }")
        check("a download cut in half is refused: the copy already there is kept", ok_ == {"sem": False, "emb": True}, str(ok_))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
