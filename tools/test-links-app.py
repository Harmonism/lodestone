"""Links in a message, in the web app (December 14, 2026): opened through harmonism.io's lodestone-read.php (mocked).

Usage: python3 tools/test-links-app.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
Checks: an X link in a message is sent to /lodestone-read.php, once, as {url}; what it returned reaches the model in
<linked_pages> with what was not read; the line under the reply says what was read and what was not; a link the
server could not open is said so; with "Open links I send" off nothing is sent and no block goes to the model;
a message without a link asks nothing; no page errors.
"""
import base64, json, os, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-links-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
OR_KEY, XAI_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "xai-" + "goodkeygoodkeygoodkeygoodkey"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8796), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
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
        READS = []
        def reader(route):
            r = route.request
            body = json.loads(r.post_data or "{}"); READS.append(body)
            u = body.get("url", "")
            if "x.com" in u:
                out = {"url": u, "kind": "x", "title": "Parviz Partokiya (@Partokiya) on X, December 4, 2026", "text": "یکی از عجیب‌ترین و جالبترین ویدئوهایی که دیدم", "got": "the post's text", "missing": "its picture or video, and the replies"}
            else:
                out = {"url": u, "kind": "page", "error": "the site refused (it may need a sign-in)"}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(out, ensure_ascii=False))
        pg.route("**/lodestone-read.php", reader)
        pg.goto("http://localhost:8796/lodestone-app/"); pg.wait_for_timeout(1200)
        pg.evaluate("""async ([k]) => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } });
          await cp.install({ semantic: false }); }""", [OR_KEY])
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1500)
        def ask(t):
            n = len(WS.get("or", []))
            pg.fill("#input", t); pg.click("#sendBtn")
            for _ in range(150):
                if len(WS.get("or", [])) > n: break
                pg.wait_for_timeout(100)
            pg.wait_for_timeout(1800)
            return WS["or"][-1] if len(WS.get("or", [])) > n else {}
        link = "https://x.com/partokiya/status/2128867772893475016/video/1?a=g7ZAv3mfKb_H4jI2Ysc&s=46"
        req = ask(f"Tu en penses quoi ? {link}")
        sysmsg = " ".join(m.get("content", "") if isinstance(m.get("content"), str) else "" for m in req.get("messages", []) if m.get("role") == "system")
        check("the link is sent to lodestone-read.php once, as {url}", READS == [{"url": link}], str(READS))
        check("what was read reaches the model, with what was not", "<linked_pages>" in sysmsg and "یکی از عجیب‌ترین" in sysmsg and "Not read: its picture or video, and the replies." in sysmsg and "do not guess" in sysmsg)
        line = pg.evaluate("[...document.querySelectorAll('.links-read')].map(x => x.textContent).join(' | ')")
        check("under the reply: what was read and what was not", "Read the post's text (Parviz Partokiya (@Partokiya) on X, December 4, 2026); not its picture or video, and the replies." in line, line)
        href = pg.evaluate("document.querySelector('.links-read a')?.href || ''")
        check("the line links to the post", href == link, href)
        req = ask("And this one? https://example.org/members/article")
        line = pg.evaluate("[...document.querySelectorAll('.links-read')].map(x => x.textContent).join(' | ')")
        sysmsg = " ".join(m.get("content", "") for m in req.get("messages", []) if m.get("role") == "system" and isinstance(m.get("content"), str))
        check("a link that could not be opened: said under the reply and to the model", "Could not open example.org: the site refused (it may need a sign-in)." in line and "Not read: the site refused" in sysmsg, line)
        n = len(READS)
        req = ask("No link here, just a question about breath.")
        sysmsg = " ".join(m.get("content", "") for m in req.get("messages", []) if m.get("role") == "system" and isinstance(m.get("content"), str))
        check("a message without a link asks nothing", len(READS) == n and "<linked_pages>" not in sysmsg)
        pg.evaluate("async () => { const st = await import('./js/store.js'); const s = await st.kv.get('settings'); s.readLinks = false; await st.kv.set('settings', s); }")
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1200)
        pg.evaluate("() => document.querySelector('#btnSettings').click()"); pg.wait_for_timeout(800)
        shown = pg.evaluate("document.querySelector('#setReadLinks') ? document.querySelector('#setReadLinks').checked : null")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
        hint = pg.evaluate("document.querySelector('#setReadLinksHint')?.textContent || ''")
        check("Settings shows the switch off, and says harmonism.io opens links here and keeps nothing", shown is False and "keeps nothing" in hint, f"{shown} {hint[:80]}")
        n = len(READS)
        req = ask(f"Once more {link}")
        sysmsg = " ".join(m.get("content", "") for m in req.get("messages", []) if m.get("role") == "system" and isinstance(m.get("content"), str))
        check("with Open links I send off: nothing sent, no block", len(READS) == n and "<linked_pages>" not in sysmsg, str(READS[n:]))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
