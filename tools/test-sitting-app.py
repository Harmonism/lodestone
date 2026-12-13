"""The sitting, in the app (December 13, 2026): a new conversation started by Live opens as a sitting.

Usage: python3 tools/test-sitting-app.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
A fake microphone; xAI's client-secret endpoint and realtime socket mocked (as test-live-app.py). Checks: Lodestone
speaks first (response.create after the session is configured); the instructions carry the sitting, the first
sitting's arrival and the Living Book's first sections, not <live_voice>; the two sitting tools are offered;
lesson_progress moves the position and stores it; close_sitting is logged, and the sitting ends on its own once
the closing words are heard; Settings shows where the teaching stands; a book chosen there starts at its
beginning; Live in a conversation that already has words is not a sitting; no page errors.
"""
import base64, json, os, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-sitting-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
OR_KEY, XAI_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "xai-" + "goodkeygoodkeygoodkeygoodkey"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8795), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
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
        pg.goto("http://localhost:8795/lodestone-app/"); pg.wait_for_timeout(1200)
        pg.evaluate("""async ([k, x]) => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k); await ph.secrets.set('voice-xai', x);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false, talkLive: true, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } });
          await cp.install({ semantic: false }); }""", [OR_KEY, XAI_KEY])
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1500)
        pg.evaluate("() => document.querySelector('#talkBtn').hidden = false")
        pg.click("#talkBtn")
        for _ in range(100):
            if any(s.get("type") == "response.create" for s in WS["sent"]): break
            pg.wait_for_timeout(100)
        pg.wait_for_timeout(800)
        ws = WS["ws"]
        types = [s.get("type") for s in WS["sent"]]
        su = next((s for s in WS["sent"] if s.get("type") == "session.update"), {}).get("session", {})
        ins = su.get("instructions", "")
        check("Lodestone speaks first: response.create after the session is configured", "response.create" in types and types.index("session.update") < types.index("response.create"), str(types[:6]))
        check("the instructions carry the sitting, not <live_voice>", "<sitting>" in ins and "<live_voice>" not in ins and "<doctrinal_backbone>" in ins)
        check("a first sitting: the arrival asks what brings them", "This is their first sitting" in ins)
        check("the Living Book's first chapter, its first two sections", "Philosophical Foundations; chapter 1 of" in ins and '<section n="1"' in ins and '<section n="2"' in ins, ins[ins.find("<lesson>"):ins.find("<lesson>") + 160])
        names = [t.get("name") for t in su.get("tools", [])]
        check("search, lesson_progress and close_sitting offered", names == ["search_corpus", "lesson_progress", "close_sitting"], str(names))
        title = pg.evaluate("document.querySelector('#chat') && (window.document.title + '')")
        pcm = (b"\x10\x00" * 4800)
        # its opening, heard
        ws.send(json.dumps({"type": "response.created"})); ws.send(json.dumps({"type": "response.output_item.added", "item": {"id": "a1", "type": "message"}}))
        ws.send(json.dumps({"type": "response.output_audio_transcript.delta", "delta": "Good morning. What is alive in you today?"})); ws.send(pcm)
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}}))
        pg.wait_for_timeout(1500)
        texts = pg.eval_on_selector_all(".msg .body", "b => b.map(x => x.textContent.trim())")
        check("its opening is kept in the conversation", "Good morning. What is alive in you today?" in texts, str(texts[-2:]))
        # the teaching reported
        n = len(WS["sent"])
        ws.send(json.dumps({"type": "response.function_call_arguments.done", "name": "lesson_progress", "arguments": json.dumps({"sections_done": 2, "note": "the opening"}), "call_id": "p1"}))
        pg.wait_for_timeout(1500)
        out = [s for s in WS["sent"][n:] if s.get("type") == "conversation.item.create"]
        o = out[0]["item"]["output"] if out else ""
        st = pg.evaluate("async () => (await import('./js/store.js')).kv.get('course')")
        check("lesson_progress: answered, and the position moved on two sections and stored", out and out[0]["item"]["call_id"] == "p1" and "Recorded. The next sitting teaches from Philosophical Foundations" in o and st and st.get("book") == "philosophical-foundations" and (st.get("piece") == 2 or st.get("ch") == 1), f"{o[:90]!r} {st and {k: st.get(k) for k in ('book', 'ch', 'piece')}}")
        ws.send(json.dumps({"type": "response.function_call_arguments.done", "name": "lesson_progress", "arguments": json.dumps({"sections_done": 2}), "call_id": "p2"}))
        pg.wait_for_timeout(800)
        st2 = pg.evaluate("async () => (await import('./js/store.js')).kv.get('course')")
        check("never more than the two sections given", st2.get("ch") == st.get("ch") and st2.get("piece") == st.get("piece"), str({k: st2.get(k) for k in ('ch', 'piece')}))
        # the close
        ws.send(json.dumps({"type": "response.function_call_arguments.done", "name": "close_sitting", "arguments": json.dumps({"carry": "Pause before you answer.", "next": "Harmonic Realism."}), "call_id": "c1"}))
        pg.wait_for_timeout(800)
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}})); pg.wait_for_timeout(300)
        ws.send(json.dumps({"type": "response.created"})); ws.send(json.dumps({"type": "response.output_item.added", "item": {"id": "a2", "type": "message"}}))
        ws.send(json.dumps({"type": "response.output_audio_transcript.delta", "delta": "Carry that pause with you. Until tomorrow."})); ws.send(pcm)
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}}))
        on_mid = pg.evaluate("!document.querySelector('#talkbar').hidden")
        pg.wait_for_timeout(6500)
        st3 = pg.evaluate("async () => (await import('./js/store.js')).kv.get('course')")
        log = (st3 or {}).get("log", [])
        check("close_sitting is logged with what to carry and where next begins", log and log[-1].get("carry") == "Pause before you answer." and log[-1].get("next") == "Harmonic Realism." and not log[-1].get("ended"), str(log[-1:]))
        off = pg.evaluate("!document.querySelector('#talkbar') || document.querySelector('#talkbar').hidden")
        toast = pg.evaluate("[...document.querySelectorAll('.toast, #toast')].map(t => t.textContent).join(' | ')")
        check("once its closing words are heard, the sitting ends on its own and says where next time begins", on_mid and off and "The sitting is over. Next time: Philosophical Foundations" in toast, f"on_mid={on_mid} off={off} toast={toast[:140]}")
        title = pg.evaluate("async () => { const st = await import('./js/store.js'); const ts = await st.threads.list(); return ts.map(t => t.title); }")
        check("its conversation is titled as a sitting", any(str(x).startswith("Sitting · ") for x in title), str(title))
        # Settings
        pg.evaluate("() => { const b = document.querySelector('[data-open=settings], #btnSettings, #openSettings'); if (b) b.click(); }")
        pg.wait_for_timeout(800)
        pg.evaluate("() => { const s = [...document.querySelectorAll('#setTalkEngine button')].find(b => b.dataset.v === 'live'); s && s.click(); }")
        pg.wait_for_timeout(1500)
        hint = pg.evaluate("document.querySelector('#setSittingHint') ? document.querySelector('#setSittingHint').textContent : ''")
        shown = pg.evaluate("!!document.querySelector('#setSittingRow') && !document.querySelector('#setSittingRow').hidden")
        check("Settings: the sitting's switch shown with where the teaching stands", shown and "Where the teaching stands: Philosophical Foundations, chapter" in hint and "1 sitting so far" in hint, f"shown={shown} {hint[:160]}")
        pg.evaluate("() => { const s = document.querySelector('#setSittingBook'); s.value = 'the-way-of-health'; s.dispatchEvent(new Event('change')); }")
        pg.wait_for_timeout(600)
        asked = pg.evaluate("() => { const c = document.querySelector('.ask-card'); const q = c ? c.textContent : ''; const y = c && c.querySelector('.btn.primary, .ask-choice.yes'); y && y.click(); return q; }")
        pg.wait_for_timeout(1000)
        check("choosing another book asks first", "The sitting teaches The Way of Health from its first chapter" in asked, asked[:100])
        st4 = pg.evaluate("async () => (await import('./js/store.js')).kv.get('course')")
        check("a book chosen in Settings starts at its beginning, the log kept", st4.get("book") == "the-way-of-health" and st4.get("ch") == 0 and st4.get("piece") == 0 and len(st4.get("log", [])) == 1, str({k: st4.get(k) for k in ('book', 'ch', 'piece')}))
        # Live in a conversation with words in it: not a sitting
        WS["sent"].clear()
        pg.evaluate("() => { const b = document.querySelector('#talkBtn'); b.hidden = false; b.click(); }"); pg.wait_for_timeout(2500)
        su2 = next((s for s in WS["sent"] if s.get("type") == "session.update"), {}).get("session", {})
        check("Live in a conversation that already has words: an ordinary live conversation", "<live_voice>" in su2.get("instructions", "") and "<sitting>" not in su2.get("instructions", "") and not any(s.get("type") == "response.create" for s in WS["sent"]), str([s.get("type") for s in WS["sent"]][:5]))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
