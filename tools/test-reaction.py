"""The reaction by voice (December 8, 2026): its fast request, its reading, its fallback.

Usage: python3 tools/test-reaction.py [path/to/lodestone/app]   (needs: pip install playwright; playwright install chromium)
In a browser against a mocked OpenRouter: reflex() sends the short instruction only (no backbone), 40 tokens,
no streaming, reasoning off; a model that refuses reasoning "none" is asked at low effort from the next call;
readReaction() reads the two lines; a reply too long to be a reaction is refused.
"""
import json, os, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "app"))
ROOT = tempfile.mkdtemp(prefix="lodestone-reaction-test-"); os.symlink(APP, os.path.join(ROOT, "lodestone-app"))
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
KEY = "sk-or-v1-" + "goodkeygoodkeygoodkey00"
REPLIES = {"Are you there?": "Yes, I'm here.\nENOUGH", "You know what I mean?": "Yeah… I do.\nMORE", "I feel very sad today.": "I hear you…\nMORE",
           "I got the job!": "Oh, that's wonderful!\nMORE", "Tell me everything": "Sure, here is a very long answer that goes on and on about everything at length.\nMORE"}
LOG = []
def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 8795), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    res = []
    def check(n, ok, d=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d else ""), flush=True)
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        refuse_none = {"on": False}
        def h(route):
            r = route.request; cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
            if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
            if "/models" in r.url: return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"data": [{"id": "deepseek/deepseek-v4.1-flash-1017", "name": "DeepSeek: V4.1 Flash", "context_length": 131072, "pricing": {"prompt": "0.0000001"}, "supported_parameters": ["reasoning"]}]}))
            body = json.loads(r.post_data or "{}"); LOG.append(body)
            if refuse_none["on"] and (body.get("reasoning") or {}).get("effort") == "none":
                return route.fulfill(status=400, content_type="application/json", headers=cors, body=json.dumps({"error": {"message": "Reasoning is mandatory for this endpoint and cannot be disabled."}}))
            said = body["messages"][-1]["content"].split("They just said: ")[-1]
            route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps({"choices": [{"message": {"content": REPLIES.get(said, "Mm-hm.\nMORE")}}]}))
        pg.route("https://openrouter.ai/**", h)
        pg.goto("http://localhost:8795/lodestone-app/index.html?test=1"); pg.wait_for_timeout(800)
        out = pg.evaluate("""async ([key, replies]) => {
          const ph = await import('./js/phone.js'), bc = await import('./js/backchannel.js');
          const e = new ph.OpenRouterEngine({ ctx: 32768 }, { model: 'deepseek/deepseek-v4.1-flash-1017' }, key);
          const out = {};
          for (const said of Object.keys(replies)) out[said] = bc.readReaction(await e.reflex(bc.reactionMessages(said, 'What has been weighing on you this week?')));
          return out;
        }""", [KEY, REPLIES])
        check("\"are you there?\" → a plain yes, and nothing more", out["Are you there?"] == {"say": "Yes, I'm here.", "enough": True}, str(out["Are you there?"]))
        check("\"you know what I mean?\" → a knowing yes, the answer follows", out["You know what I mean?"] == {"say": "Yeah… I do.", "enough": False})
        check("\"I feel very sad\" → a quiet acknowledgement", out["I feel very sad today."] == {"say": "I hear you…", "enough": False})
        check("good news → warmth", out["I got the job!"]["say"] == "Oh, that's wonderful!")
        check("a reply too long to be a reaction is refused", out["Tell me everything"] is None)
        first = LOG[0]
        check("the fast request: short instruction only, no backbone", first["messages"][0]["content"].startswith("You give only the instinctive spoken reaction") and "doctrinal_backbone" not in json.dumps(first) and len(json.dumps(first)) < 4000, f"{len(json.dumps(first))} bytes")
        check("40 tokens, not streamed, reasoning off, the privacy setting kept", first["max_tokens"] == 40 and not first.get("stream") and first.get("reasoning", {}).get("effort") == "none" and first.get("provider", {}).get("data_collection") == "deny", str({k: first.get(k) for k in ("max_tokens", "stream", "reasoning", "provider")}))
        check("Lodestone's last words go with it, for \"you know what I mean?\"", "What has been weighing on you this week?" in first["messages"][1]["content"])
        refuse_none["on"] = True; LOG.clear()
        seq = pg.evaluate("""async ([key]) => {
          const ph = await import('./js/phone.js'), bc = await import('./js/backchannel.js');
          const e = new ph.OpenRouterEngine({ ctx: 32768 }, { model: 'anthropic/claude-opus-5.5' }, key);
          const a = await e.reflex(bc.reactionMessages('Are you there?')), b2 = await e.reflex(bc.reactionMessages('Are you there?'));
          return [a, b2];
        }""", [KEY])
        efforts = [(l.get("reasoning") or {}).get("effort") for l in LOG]
        check("a model that will not turn reasoning off: no reaction this time, low effort the next", seq[0] is None and seq[1] and efforts == ["none", "low"], f"{seq} {efforts}")
        parsed = pg.evaluate("""async () => { const bc = await import('./js/backchannel.js'); return [bc.readReaction('"Oui, je suis là."\\nENOUGH'), bc.readReaction('Réaction : Je vous entends…\\nMORE'), bc.readReaction(''), bc.readReaction('<think>x</think>Mm, yeah.')]; }""")
        check("quotes, labels and thinking stripped; French kept", parsed[0] == {"say": "Oui, je suis là.", "enough": True} and parsed[1] == {"say": "Je vous entends…", "enough": False} and parsed[2] is None and parsed[3] == {"say": "Mm, yeah.", "enough": False}, str(parsed))
        check("no page errors", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown(); print(f"\n{sum(res)} of {len(res)} passed"); sys.exit(0 if all(res) else 1)
if __name__ == "__main__": main()
