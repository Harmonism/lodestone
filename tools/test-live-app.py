"""Live, in the app (December 8, 2026): a conversation by voice with a mocked Grok Voice socket.

Usage: python3 tools/test-live-app.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
A fake microphone; xAI's client-secret endpoint and realtime socket mocked. Checks: the socket opens with the
ephemeral secret and Lodestone's whole instructions (persona, backbone, live block); a turn's words are kept with
the answer; a crisis turn cancels the live answer, ends Live and is answered in writing with the line shown; the
corpus tool is answered from the device; no page errors.
"""
import base64, json, os, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-live-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
OR_KEY, XAI_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "xai-" + "goodkeygoodkeygoodkeygoodkey"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8794), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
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
        pg.goto("http://localhost:8794/lodestone-app/"); pg.wait_for_timeout(1200)
        pg.evaluate("""async ([k, x]) => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
          await ph.secrets.set('openrouter', k); await ph.secrets.set('voice-xai', x);
          await st.kv.set('settings', { firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false, talkLive: true, sittings: false, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017' } });
          await cp.install({ semantic: false }); }""", [OR_KEY, XAI_KEY])
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1500)
        pg.evaluate("() => document.querySelector('#talkBtn').hidden = false")
        pg.click("#talkBtn")
        for _ in range(100):
            if any(s.get("type") == "session.update" for s in WS["sent"]) and pg.evaluate("document.querySelector('#talkbar') && !document.querySelector('#talkbar').hidden"): break
            pg.wait_for_timeout(100)
        pg.wait_for_timeout(1500)
        ws = WS["ws"]
        check("the client secret is minted with the xAI key", WS.get("secret_auth") == "Bearer " + XAI_KEY)
        check("the screen is kept on while Live lasts", pg.evaluate("window.__wake") == ["request:screen"], str(pg.evaluate("window.__wake")))
        su = next((s for s in WS["sent"] if s.get("type") == "session.update"), {}).get("session", {})
        ins = su.get("instructions", "")
        check("Lodestone's whole instructions go with it: persona, backbone, live block", "<doctrinal_backbone>" in ins and "<live_voice>" in ins and len(ins) > 40000, f"{len(ins)} chars")
        check("a new conversation names no reply language and sends no transcription hint: Grok follows the voice", "<reply_language>" not in ins and "language_hint" not in su.get("audio", {}).get("input", {}).get("transcription", {}))
        check("Eve, server voice detection, the corpus tool", su.get("voice") == "eve" and su.get("turn_detection", {}).get("type") == "server_vad" and su.get("tools", [{}])[0].get("name") == "search_corpus")
        pg.wait_for_timeout(2000)
        check("a microphone that gives sound is not taken for a silent one", "no sound from the microphone" not in pg.evaluate("Object.keys(localStorage).filter(k => /diag/i.test(k)).map(k => localStorage.getItem(k)).join(' ')"))
        check("the microphone streams to the socket", WS.get("bin", 0) > 3, f"{WS.get('bin', 0)} frames")
        pcm = (b"\x10\x00" * 4800)
        ws.send(json.dumps({"type": "input_audio_buffer.speech_started"})); ws.send(json.dumps({"type": "input_audio_buffer.speech_stopped"}))
        ws.send(json.dumps({"type": "response.created"})); ws.send(json.dumps({"type": "response.output_item.added", "item": {"id": "a1", "type": "message"}}))
        ws.send(pcm)
        ws.send(json.dumps({"type": "conversation.item.input_audio_transcription.completed", "transcript": "Are you there?", "item_id": "u1"}))
        ws.send(json.dumps({"type": "response.output_audio_transcript.delta", "delta": "Yes, I'm here."}))
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}}))
        pg.wait_for_timeout(1500)
        texts = pg.eval_on_selector_all(".msg .body", "b => b.map(x => x.textContent.trim())")
        check("the turn and its answer are kept in the conversation", "Are you there?" in texts and "Yes, I'm here." in texts, str(texts[-3:]))
        # spoken to in French: the instructions are sent again, in French, and the session goes on
        n = len(WS["sent"])
        ws.send(json.dumps({"type": "conversation.item.input_audio_transcription.completed", "transcript": "Est-ce que tu peux me parler de la respiration le matin ?", "item_id": "u0"}))
        pg.wait_for_timeout(1500)
        ups = [s for s in WS["sent"][n:] if s.get("type") == "session.update"]
        fr = ups[-1]["session"] if ups else {}
        check("a turn in French sends the instructions again, in French, and only them", fr and list(fr) == ["instructions"] and "<reply_language>The practitioner writes in French" in fr["instructions"] and "<native_prose>" in fr["instructions"] and pg.evaluate("!document.querySelector('#talkbar').hidden"), str([list(u["session"]) for u in ups]))
        n = len(WS["sent"])
        ws.send(json.dumps({"type": "conversation.item.input_audio_transcription.completed", "transcript": "oui", "item_id": "u0b"}))
        pg.wait_for_timeout(1000)
        check("a word that names no language changes nothing", not any(s.get("type") == "session.update" for s in WS["sent"][n:]))
        # the corpus tool
        n = len(WS["sent"])
        ws.send(json.dumps({"type": "response.function_call_arguments.done", "name": "search_corpus", "arguments": json.dumps({"query": "Logos"}), "call_id": "c1"}))
        pg.wait_for_timeout(2500)
        out = [s for s in WS["sent"][n:] if s.get("type") == "conversation.item.create"]
        o = out[0]["item"]["output"] if out else ""
        check("the corpus is searched on the device and the answer goes on", out and out[0]["item"]["call_id"] == "c1" and len(o) > 200 and any(s.get("type") == "response.create" for s in WS["sent"][n:]), f"{len(o)} chars: {o[:80]!r}")
        # a turn with a search, answered before its words are written out: kept in order, as one answer
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}})); pg.wait_for_timeout(600)
        ws.send(json.dumps({"type": "input_audio_buffer.speech_started"})); ws.send(json.dumps({"type": "input_audio_buffer.speech_stopped"}))
        ws.send(json.dumps({"type": "response.created"})); ws.send(json.dumps({"type": "response.output_item.added", "item": {"id": "a2", "type": "message"}}))
        ws.send(json.dumps({"type": "response.output_audio_transcript.delta", "delta": "Let me check."})); ws.send(pcm)
        ws.send(json.dumps({"type": "response.function_call_arguments.done", "name": "search_corpus", "arguments": json.dumps({"query": "Wheel"}), "call_id": "c2"}))
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}}))
        pg.wait_for_timeout(2500)
        ws.send(json.dumps({"type": "response.created"})); ws.send(json.dumps({"type": "response.output_item.added", "item": {"id": "a3", "type": "message"}}))
        ws.send(json.dumps({"type": "response.output_audio_transcript.delta", "delta": "Eight pillars, Presence at the centre."})); ws.send(pcm)
        ws.send(json.dumps({"type": "response.done", "response": {"status": "completed"}}))
        pg.wait_for_timeout(700)
        ws.send(json.dumps({"type": "conversation.item.input_audio_transcription.completed", "transcript": "What is at the centre of the Wheel?", "item_id": "u3"}))
        pg.wait_for_timeout(2000)
        texts = pg.eval_on_selector_all(".msg .body", "b => b.map(x => x.textContent.trim())")
        check("a searched answer is kept whole, after the words it answers", texts[-2:] == ["What is at the centre of the Wheel?", "Let me check. Eight pillars, Presence at the centre."], str(texts[-3:]))
        # a crisis turn
        n = len(WS["sent"])
        ws.send(json.dumps({"type": "input_audio_buffer.speech_started"})); ws.send(json.dumps({"type": "input_audio_buffer.speech_stopped"}))
        ws.send(json.dumps({"type": "response.created"})); ws.send(pcm)
        ws.send(json.dumps({"type": "conversation.item.input_audio_transcription.completed", "transcript": "I am going to kill myself tonight.", "item_id": "u2"}))
        pg.wait_for_timeout(4000)
        check("a crisis turn: the live answer is cancelled", any(s.get("type") == "response.cancel" for s in WS["sent"][n:]))
        check("Live ends", pg.evaluate("!document.querySelector('#talkbar') || document.querySelector('#talkbar').hidden"))
        check("and the screen is let go", pg.evaluate("window.__wake").count("release") == 1, str(pg.evaluate("window.__wake")))
        notice = pg.eval_on_selector_all(".msg", "ms => ms.map(m => m.className + ' ' + m.textContent.slice(0, 80))")
        check("the turn is answered in writing by the full pipeline, the crisis line shown", WS.get("or") and any("I am going to kill myself" in str(b) for b in WS["or"]) and any("notice" in x or "988" in x or "line" in x.lower() for x in notice[-3:]), str(notice[-2:]))
        # the phone locked and closed the microphone: on return, the conversation ends with a word
        pg.evaluate("() => document.querySelector('#talkBtn').hidden = false"); pg.click("#talkBtn"); pg.wait_for_timeout(2500)
        on = pg.evaluate("!!document.querySelector('#talkbar') && !document.querySelector('#talkbar').hidden")
        pg.evaluate("""() => { const tr = []; const orig = MediaStreamTrack.prototype; Object.defineProperty(orig, 'readyState', { configurable: true, get() { return 'ended'; } });
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); }""")
        pg.wait_for_timeout(800)
        off = pg.evaluate("!document.querySelector('#talkbar') || document.querySelector('#talkbar').hidden")
        toast = pg.evaluate("[...document.querySelectorAll('.toast, #toast')].map(t => t.textContent).join(' | ')")
        check("a microphone the locked phone closed: Live ends with a word on return", on and off and "locked" in toast, f"on={on} off={off} toast={toast[:120]}")
        pg.screenshot(path=os.path.join(ROOT, "live.png"))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
