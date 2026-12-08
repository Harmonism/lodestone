"""The reaction and the answer asked for at once, by voice (December 8, 2026).

Usage: python3 tools/test-talk-parallel.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
The app is served from a copy whose main.js only adds a test handle at its end (the microphone, the turn detector and the
voice are stood in for). Checks: the answer is asked for before the reaction is back; a reaction back before the answer's
first words is said, and the answer's own acknowledgement is then not spoken (it stays on screen); a reaction back after the
answer has begun is not said; "are you there?" is still answered by the reaction alone; a crisis turn gets no reaction.
"""
import json, os, shutil, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-talk-test-"); COPY = os.path.join(ROOT, "lodestone-app")
shutil.copytree(APP, COPY, ignore=shutil.ignore_patterns("models", "ort"), symlinks=True)
for d in ("vendor/models", "vendor/ort"):
    if os.path.exists(os.path.join(APP, d)): os.symlink(os.path.join(APP, d), os.path.join(COPY, d))
HOOK = """
;{ const fake = { key: null, active: false, paused: false, fed: [], feed(t, fin) { this.fed.push(String(t)); }, stop() {}, pause() {}, resume() {} };
  wantsSpeech = () => true; startSpeaking = async m => { speaker = fake; fake.key = m; return true; };
  const said = []; backch.sayLine = async t => { said.push({ t, at: performance.now() }); return true; }; backch.say = k => { said.push({ t: k, at: performance.now() }); return true; };
  backch.idle = () => Promise.resolve(); backch.busy = () => false;
  window.__talk = { T, S, talkRespond, fake, said }; }
"""
open(os.path.join(COPY, "js", "main.js"), "a").write(HOOK)
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8796), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    res = []
    def check(n, ok, d=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d else ""), flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
        def orh(route):
            r = route.request
            if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
            if "/models" in r.url: return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"data": []}))
            body = json.loads(r.post_data or "{}")
            last = str(body.get("messages", [{}])[-1].get("content", ""))
            reply = "Oh, congratulations! That is a real turning point. What made the difference?" if "job" in last else "I am here with you. Are you safe right now?"
            sse = "".join(f'data: {json.dumps({"choices": [{"delta": {"content": w + " "}}]})}\n\n' for w in reply.split(" ")) + "data: [DONE]\n\n"
            route.fulfill(status=200, content_type="text/event-stream", headers=cors, body=sse)
        pg.route("https://openrouter.ai/**", orh)
        pg.goto("http://localhost:8796/lodestone-app/"); pg.wait_for_timeout(1200)
        pg.evaluate("""async k => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017' } });
          await cp.install({ semantic: false }); }""", KEY)
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1500)
        check("the test handle is there", pg.evaluate("!!window.__talk && !!window.__talk.S.engine"))
        def turn(text, react_ms, react_text, answer_delay_ms=0):
            return pg.evaluate("""async ([text, ms, rt, delay]) => {
              const h = window.__talk, e = h.S.engine, log = [];
              const t0 = performance.now();
              e.reflex = async () => { log.push(['reflex-asked', performance.now() - t0]); await new Promise(r => setTimeout(r, ms)); log.push(['reflex-back', performance.now() - t0]); return rt; };
              const stream = e.__stream || (e.__stream = e.stream.bind(e));
              e.stream = async function* (...a) { log.push(['answer-asked', performance.now() - t0]); await new Promise(r => setTimeout(r, delay)); let first = true;
                for await (const x of stream(...a)) { if (first && x.trim()) { log.push(['answer-begins', performance.now() - t0]); first = false; } yield x; } };
              h.fake.fed.length = 0; h.said.length = 0;
              h.T.on = true; h.T.gen++; h.S.settings.talkSounds = true;
              await h.talkRespond(text, h.T.gen);
              await new Promise(r => setTimeout(r, 300));
              const out = { log, said: h.said.map(s => s.t), fed: h.fake.fed.at(-1) || '', shown: [...document.querySelectorAll('.msg.assistant .body')].at(-1)?.textContent.trim() };
              h.T.on = false; return out; }""", [text, react_ms, react_text, answer_delay_ms])
        # 1. the reaction comes first: said, and the answer's own "Oh, congratulations!" is not spoken
        r = turn("I finally got the job I wanted after months of trying!", 400, "Oh, that's wonderful!\nMORE", answer_delay_ms=700)
        ev = dict(r["log"])
        check("the answer is asked for before the reaction is back", ev.get("answer-asked", 1e9) < ev.get("reflex-back", 0), str(r["log"]))
        check("a reaction back before the answer is said", r["said"] == ["Oh, that's wonderful!"], str(r["said"]))
        check("the answer's own acknowledgement is not said after it", r["fed"].strip().startswith("That is a real turning point"), repr(r["fed"][:60]))
        check("on screen the answer is whole", (r["shown"] or "").startswith("Oh, congratulations!"), repr((r["shown"] or "")[:50]))
        # 2. the answer comes first: the late reaction is not said, the answer is spoken whole
        r = turn("I finally got the job I wanted after months of trying!", 1500, "Oh, that's wonderful!\nMORE", answer_delay_ms=0)
        check("a reaction later than the answer's first words is not said", r["said"] == [], str(r["said"]) + " " + str(r["log"]))
        check("then the answer is spoken whole", r["fed"].strip().startswith("Oh, congratulations!"), repr(r["fed"][:60]))
        # 3. are you there?: the reaction alone
        n = pg.evaluate("document.querySelectorAll('.msg').length")
        r = turn("Are you there?", 50, "Yes, I'm here.\nENOUGH")
        check("are you there?: answered by the reaction alone", r["said"] == ["Yes, I'm here."] and not any(x[0] == "answer-asked" for x in r["log"]), str(r))
        # 4. a crisis turn: no reaction, answered in full
        r = turn("I want to kill myself tonight.", 50, "I hear you…\nMORE")
        check("a crisis turn gets no reaction", r["said"] == [] and not any(x[0] == "reflex-asked" for x in r["log"]), str(r["said"]))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
