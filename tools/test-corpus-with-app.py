"""The corpus goes with the web app: a new version, however it arrives, brings the current corpus once; Settings
takes both with one button. A copy of app/ is served and its published version and corpus are changed as a deploy would.
Usage: python3 tools/test-corpus-with-app.py [app folder]     (needs playwright)"""
import json, os, re, shutil, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-corpus-app-"); W = os.path.join(ROOT, "lodestone-app")
shutil.copytree(APP, W, ignore=shutil.ignore_patterns("models", "ort"))
GOT, FAIL = [], set()
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
    def do_GET(self):
        n = self.path.split("?")[0].rsplit("/", 1)[-1]
        if "/corpus/" in self.path: GOT.append(n)
        if n in FAIL: return self.send_error(503)
        super().do_GET()
def publish(shell=None, pack=None):
    if shell:
        p = os.path.join(W, "sw.js"); s = open(p, encoding="utf-8").read()
        open(p, "w", encoding="utf-8").write(re.sub(r'const VERSION = "[^"]+"', f'const VERSION = "lodestone-shell-v{shell}"', s, count=1))
    if pack:
        for n in ("runtime.json", "embeddings.json"):
            p = os.path.join(W, "corpus", n); d = json.load(open(p, encoding="utf-8")); (d["pack"] if n == "runtime.json" else d)["corpus_hash"] = pack
            json.dump(d, open(p, "w", encoding="utf-8"))
KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://localhost:{srv.server_port}/lodestone-app/"; res = []
    def check(n, ok, d=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + (f" ({d})" if d and not ok else ""), flush=True)
    publish(9001, "old")
    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(); ctx.add_init_script("try { localStorage.setItem('lodestone-signin-ask', 'never'); } catch (e) {}")
        pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        ctx.route(re.compile(r"^https://"), lambda r: r.abort())
        kv = lambda k: pg.evaluate("async k => (await import('./js/store.js')).kv.get(k)", k)
        def until(f, n=60):
            for _ in range(n):
                try:
                    if f(): return True
                except Exception: pass
                pg.wait_for_timeout(500)
            return False
        held = lambda h: until(lambda: (kv("pack") or {}).get("corpus_hash") == h)
        done = lambda v: until(lambda: kv("corpusFor") == {"v": f"lodestone-shell-v{v}", "done": True})
        pg.goto(url); pg.wait_for_timeout(1500)
        pg.evaluate("""async k => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: true, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } });
          await cp.install({ semantic: true }); }""", KEY)
        pg.reload(); GOT.clear()
        check("a current corpus is noted for the version, not downloaded", done(9001) and "corpus.json" not in GOT, str((kv("corpusFor"), GOT)))
        publish(pack="between"); GOT.clear(); pg.reload(); pg.wait_for_timeout(6000)
        check("a corpus published without a new version waits to be asked for", not GOT, str(GOT))
        publish(9002, "new1"); pg.reload()
        check("a new version offers its reload", until(lambda: pg.is_visible("#updateBar")))
        pg.click("#updateBar .btn.primary")
        check("reloaded into it, the corpus follows by itself", held("new1") and done(9002), str((kv("pack"), kv("corpusFor"))))
        FAIL.add("embeddings.bin"); publish(9003, "new2"); pg.reload(); until(lambda: pg.is_visible("#updateBar")); pg.reload()
        check("vectors that fail leave the version to be tried again", held("new2") and (kv("corpusFor") or {}).get("tries") == 1, str(kv("corpusFor")))
        FAIL.clear(); pg.reload(); check("and the next opening brings them", done(9003) and kv("pack")["semantic"] is True, str(kv("corpusFor")))
        press = lambda: pg.evaluate("document.querySelector('#setCheckUpdate').click()")
        msg = lambda: pg.text_content("#setUpdateMsg")
        publish(pack="new3"); press(); until(lambda: "newer corpus" in msg())
        check("corpus alone: one button, Update now", pg.evaluate("[...document.querySelectorAll('#setUpdateMsg button')].map(b => b.textContent)") == ["Update now"], msg())
        pg.evaluate("document.querySelector('#setUpdateMsg button').click()")
        check("it is taken without a reload", held("new3") and until(lambda: msg() == "Corpus updated."), msg())
        publish(9004, "new4"); press(); until(lambda: "newer corpus" in msg())
        check("both newer: one button for the two", "v9004 is available" in msg() and pg.evaluate("[...document.querySelectorAll('#setUpdateMsg button')].map(b => b.textContent)") == ["Update and reload"], msg())
        with pg.expect_navigation(timeout=60000): pg.evaluate("document.querySelector('#setUpdateMsg button').click()")
        check("it brings the corpus and the new version", held("new4") and done(9004), str((kv("pack"), kv("corpusFor"))))
        press(); until(lambda: "current corpus" in msg())
        check("then both are current", "Lodestone is current (v9004)" in msg(), msg())
        check("no page errors", not errs, "; ".join(errs)[:300]); b.close()
    srv.shutdown(); shutil.rmtree(ROOT, ignore_errors=True)
    print(f"{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
