"""Live's voice, chosen in Settings (December 8, 2026).

Usage: python3 tools/test-live-voice.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
xAI's voice list, its speech endpoint and realtime socket mocked. Checks: Settings → Spoken replies lists Grok Voice's voices
for the key when Live is chosen; a voice is heard before it is chosen; a chosen voice and a voice of one's own (by ID) are
kept; a live conversation opens in the voice chosen; without a choice it is Eve; in French the picker is in French.
"""
import base64, json, os, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-voice-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
OR_KEY, XAI_KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00", "xai-" + "goodkeygoodkeygoodkeygoodkey"
VOICES = [{"voice_id": "ara", "name": "Ara", "language": None}, {"voice_id": "eve", "name": "Eve", "language": None}, {"voice_id": "helios", "name": "Helios", "language": None}, {"voice_id": "liora", "name": "Liora", "language": None}]
MP3 = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "silence.mp3"), "rb").read() if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "silence.mp3")) else b"ID3\x04\x00\x00\x00\x00\x00\x00"
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8797), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    res = []
    def check(n, ok, d=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d else ""), flush=True)
    X = {"tts": [], "sent": []}
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
        ctx = b.new_context(viewport={"width": 1280, "height": 900}, permissions=["microphone"])
        ctx.add_init_script("try { localStorage.setItem('lodestone-signin-ask', 'never'); } catch (e) {}")
        pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
        def xai(route):
            r = route.request
            if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
            if r.url.endswith("/tts/voices"):
                X["voices_auth"] = r.headers.get("authorization")
                return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"voices": VOICES}))
            if r.url.endswith("/tts"):
                X["tts"].append(json.loads(r.post_data or "{}"))
                return route.fulfill(status=200, content_type="audio/mpeg", headers=cors, body=MP3)
            if "client_secrets" in r.url:
                return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"value": "eph", "expires_at": int(time.time()) + 300}))
            route.fulfill(status=200, content_type="application/json", headers=cors, body="{}")
        pg.route("https://api.x.ai/**", xai)
        pg.route("https://openrouter.ai/**", lambda route: route.fulfill(status=204, headers=cors) if route.request.method == "OPTIONS" else route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"data": []})))
        def on_ws(ws):
            X["ws"] = ws
            def msg(m):
                if isinstance(m, bytes): return
                j = json.loads(m); X["sent"].append(j)
                if j.get("type") == "session.update":
                    if X.get("refuse") and j["session"].get("voice") == X["refuse"]: ws.send(json.dumps({"type": "error", "error": {"message": f"Invalid voice: {X['refuse']}"}}))
                    else: ws.send(json.dumps({"type": "session.updated", "session": {}}))
            ws.on_message(msg)
        pg.route_web_socket("wss://api.x.ai/v1/realtime**", on_ws)
        pg.goto("http://localhost:8797/lodestone-app/"); pg.wait_for_timeout(1200)
        def setup(extra):
            pg.evaluate("""async ([k, x, extra]) => { const ph = await import('./js/phone.js'), st = await import('./js/store.js'), cp = await import('./js/corpus.js');
              await ph.secrets.set('openrouter', k); await ph.secrets.set('voice-xai', x);
              await st.kv.set('settings', Object.assign({ firstRun: { v: 1, at: Date.now(), path: 'recommended' }, tier: 'openrouter', semantic: false, talkLive: true, remote: { tier: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017' } }, extra));
              await cp.install({ semantic: false }); }""", [OR_KEY, XAI_KEY, extra])
            pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1200)
        def open_voice():
            pg.click('#btnSettings' if pg.is_visible('#btnSettings') else '#btnSettingsSide'); pg.wait_for_selector("#drawerSettings:not([hidden])")
            tab = pg.locator("#drawerSettings button:has-text('Spoken replies'), #drawerSettings a:has-text('Spoken replies'), #drawerSettings button:has-text('Réponses parlées')")
            if tab.count(): tab.first.click()
            pg.wait_for_timeout(1500)
        def close_settings():
            pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
        def live_voice():
            X["sent"].clear()
            pg.evaluate("() => document.querySelector('#talkBtn').hidden = false"); pg.click("#talkBtn")
            for _ in range(60):
                if any(s.get("type") == "session.update" for s in X["sent"]): break
                pg.wait_for_timeout(100)
            v = next((s for s in X["sent"] if s.get("type") == "session.update"), {}).get("session", {}).get("voice")
            pg.keyboard.press("Escape"); pg.wait_for_timeout(600)
            return v
        setup({})
        check("with no choice, Live speaks as Eve", live_voice() == "eve")
        open_voice()
        check("the picker shows when Live is chosen", pg.is_visible("#setLiveVoice"))
        opts = pg.eval_on_selector_all("#setLiveVoice option", "os => os.map(o => [o.value, o.textContent])")
        check("Grok Voice's voices, fetched with the xAI key", [o[0] for o in opts][1:5] == ["ara", "eve", "helios", "liora"] and X.get("voices_auth") == "Bearer " + XAI_KEY, str(opts))
        check("the count is said", "4 voices" in pg.text_content("#setLiveVoiceHint"), pg.text_content("#setLiveVoiceHint"))
        pg.select_option("#setLiveVoice", "liora"); pg.wait_for_timeout(300)
        pg.click("#setLiveVoiceHear"); pg.wait_for_timeout(1500)
        check("heard before it is chosen: the line in that voice", X["tts"] and X["tts"][-1].get("voice_id") == "liora" and "live conversation" in X["tts"][-1].get("text", ""), str(X["tts"][-1:]))
        kept = pg.evaluate("async () => (await (await import('./js/store.js')).kv.get('settings')).liveVoice")
        check("the choice is kept", kept == "liora", str(kept))
        close_settings()
        check("Live opens in the voice chosen", live_voice() == "liora")
        open_voice()
        pg.select_option("#setLiveVoice", "__own"); pg.wait_for_timeout(200)
        check("a voice of one's own: its ID is asked for", pg.is_visible("#setLiveVoiceOwn"))
        pg.fill("#setLiveVoiceOwn", "bad id!"); pg.click("#setLiveVoiceOwnSave"); pg.wait_for_timeout(300)
        kept = pg.evaluate("async () => (await (await import('./js/store.js')).kv.get('settings')).liveVoice")
        check("a malformed ID is refused", kept == "liora", str(kept))
        pg.fill("#setLiveVoiceOwn", "nlbqfwie"); pg.click("#setLiveVoiceOwnSave"); pg.wait_for_timeout(1200)
        check("the own voice is kept and shown", pg.input_value("#setLiveVoice") == "__own" and "nlbqfwie" in pg.text_content("#setLiveVoice option[value='__own']"), pg.text_content("#setLiveVoice option[value='__own']"))
        close_settings()
        check("Live opens in one's own voice", live_voice() == "nlbqfwie")
        open_voice(); pg.select_option("#setLiveVoice", ""); pg.wait_for_timeout(300); close_settings()
        check("back to the default: Eve", live_voice() == "eve")
        # a male voice: Helios; refused by the server, Rex
        pg.evaluate("async () => { const st = await import('./js/store.js'); const s = await st.kv.get('settings'); s.voice = Object.assign({}, s.voice, { gender: 'male' }); await st.kv.set('settings', s); }")
        pg.reload(); pg.wait_for_selector("#main:not([hidden])", timeout=60000); pg.wait_for_timeout(1000)
        check("a male voice: Helios", live_voice() == "helios")
        X["refuse"] = "helios"
        X["sent"].clear()
        pg.evaluate("() => document.querySelector('#talkBtn').hidden = false"); pg.click("#talkBtn")
        for _ in range(80):
            if sum(1 for s in X["sent"] if s.get("type") == "session.update") >= 2: break
            pg.wait_for_timeout(100)
        ups = [s["session"].get("voice") for s in X["sent"] if s.get("type") == "session.update"]
        pg.wait_for_timeout(500); on = pg.evaluate("!!document.querySelector('#talkbar') && !document.querySelector('#talkbar').hidden")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(600); X["refuse"] = None
        check("Helios refused by the server: Live opens in Rex", ups == ["helios", "rex"] and on, f"{ups} on={on}")
        # French
        setup({"lang": "fr", "liveVoice": "liora"})
        open_voice()
        first = pg.text_content("#setLiveVoice option[value='']")
        check("in French", first.startswith("Eve ou Helios") and "voix, toutes multilingues" in pg.text_content("#setLiveVoiceHint") and pg.text_content("#setLiveVoiceHear").strip() == "L’écouter", f"{first} | {pg.text_content('#setLiveVoiceHint')} | {pg.text_content('#setLiveVoiceHear')}")
        check("a kept voice is selected on opening", pg.input_value("#setLiveVoice") == "liora")
        pg.locator("#setLiveVoiceRow").scroll_into_view_if_needed(); pg.wait_for_timeout(300); pg.locator("#setVoice").screenshot(path=os.path.join(ROOT, "voice.png"))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed · {ROOT}"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
