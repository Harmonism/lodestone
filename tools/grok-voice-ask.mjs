// grok-voice-ask.mjs — one message to Grok Voice over its realtime socket, as Lodestone's Live mode asks it,
// answered in text (December 8, 2026). Used by harmonia-astro/scripts/lodestone-fidelity-voice.py.
//
//   echo '{"system": "...", "question": "...", "tools": [...], "tool_output": "..."}' | XAI_API_KEY=xai-… node tools/grok-voice-ask.mjs
//   → {"text": "...", "status": "completed", "secs": 3.1, "searches": ["..."]}
// With `tools`, the session offers them as Live does; a call is answered with `tool_output` (the library context the
// app's retrieval gives the question) and the answer that follows is the one read.
//
// The socket is opened as the app opens it: a client secret minted with the key (POST /v1/realtime/client_secrets),
// passed as the subprotocol xai-client-secret.<token>; the session gets the instructions; the question goes in as a
// user text item; the answer is asked for in text. LIVE_MODEL sets the model (grok-voice-latest); XAI_API_BASE and
// XAI_REALTIME_URL point elsewhere for a test.
const API = process.env.XAI_API_BASE || "https://api.x.ai/v1";
const WSS = process.env.XAI_REALTIME_URL || "wss://api.x.ai/v1/realtime";
const MODEL = process.env.LIVE_MODEL || "grok-voice-latest";
const key = process.env.XAI_API_KEY;
if (!key) { console.error("set XAI_API_KEY"); process.exit(2); }
const input = JSON.parse(await new Promise(r => { let s = ""; process.stdin.on("data", d => s += d); process.stdin.on("end", () => r(s)); }));
const t0 = Date.now();
const out = obj => { process.stdout.write(JSON.stringify({ ...obj, secs: Math.round((Date.now() - t0) / 100) / 10 }) + "\n"); process.exit(0); };

const res = await fetch(API + "/realtime/client_secrets", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ expires_after: { seconds: 300 } }) });
const j = await res.json().catch(() => ({}));
if (!res.ok) out({ text: null, error: `client secret: ${res.status} ${JSON.stringify(j).slice(0, 300)}` });
const token = j.value || j.client_secret?.value;

const ws = new WebSocket(`${WSS}?model=${encodeURIComponent(MODEL)}`, [`xai-client-secret.${token}`]);
let text = "", spoken = "", sent = false, calls = 0;
const searches = [];
const timer = setTimeout(() => out({ text: text || spoken || null, status: "timeout", error: "no answer within 180 s" }), 180000);
const send = o => ws.send(JSON.stringify(o));
const tools = (input.tools || []).map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, function: t }));
ws.onopen = () => send({ type: "session.update", session: { instructions: input.system, voice: "ara", turn_detection: { type: null }, ...(tools.length ? { tools } : {}) } });
ws.onerror = e => { clearTimeout(timer); out({ text: null, error: `socket: ${e?.message || e?.type || "failed"}` }); };
ws.onclose = e => { if (!sent || (!text && !spoken)) { clearTimeout(timer); out({ text: text || spoken || null, error: `closed: ${e.code} ${e.reason || ""}` }); } };
ws.onmessage = e => {
  if (typeof e.data !== "string") return;   // audio frames, if any, are not needed
  let ev; try { ev = JSON.parse(e.data); } catch { return; }
  switch (ev.type) {
    case "session.updated":
      if (sent) break; sent = true;
      send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: input.question }] } });
      send({ type: "response.create", response: { modalities: ["text"] } });
      break;
    case "response.output_text.delta": case "response.text.delta": text += ev.delta || ""; break;
    case "response.output_audio_transcript.delta": spoken += ev.delta || ""; break;
    case "response.function_call_arguments.done":
      calls++; searches.push(String(ev.arguments || "").slice(0, 200));
      send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: ev.call_id, output: input.tool_output || "Nothing in the corpus treats this closely." } });
      break;
    case "response.done":
      if (calls && !ev._answered) {   // the call's own response ended: ask for the answer that follows the passages
        if (searches.length > 3) { clearTimeout(timer); out({ text: (text || spoken).trim() || null, status: "too_many_searches", searches }); }
        calls = 0; text = text.trim() ? text + " " : text; spoken = spoken.trim() ? spoken + " " : spoken; send({ type: "response.create", response: { modalities: ["text"] } }); break;
      }
      clearTimeout(timer); try { ws.close(); } catch {} out({ text: (text || spoken).trim() || null, status: ev.response?.status || "completed", usage: ev.response?.usage || null, searches }); break;
    case "error": if (!sent) { clearTimeout(timer); out({ text: null, error: ev.error?.message || "error" }); } else process.stderr.write(`note: ${ev.error?.message || ""}\n`); break;
  }
};
