// live.js — a conversation by voice with a speech-to-speech model (December 8, 2026).
//
// Lodestone's own conversation by voice is a cascade: it hears the end of a turn, writes the
// words out, asks the model, and reads the answer aloud. A speech-to-speech model hears the
// voice and answers in voice, as ChatGPT's voice mode does, so it answers within a fraction of
// a second and hears how something was said. This is that path, opt-in (Settings → Spoken
// replies → Conversation by voice → Live), on xAI's Grok Voice under the practitioner's own
// xAI key: wss://api.x.ai/v1/realtime, a clone of OpenAI's Realtime protocol, authenticated in
// the browser by a short-lived client secret minted with the key (the key itself never goes
// into the socket).
//
// What it changes, said plainly to the practitioner where it is chosen (main.js):
//   the voice itself goes to xAI, not only the text of the answer;
//   the model answers before Lodestone has read the words. So its first audio is held until the
//   turn's transcript has passed the crisis gate, the care layer, witness mode and the situation
//   notes (main.js liveHeard), at most HOLD_MS; a turn they mark is cancelled before it is
//   heard and answered in writing by the full pipeline. A transcript later than HOLD_MS is
//   checked when it comes, and a marked turn is then cut short.
//   Grok Voice is not among the models tested against the doctrine.
//
// Sound in: the microphone at 16 kHz through turn-worklet.js, sent as raw PCM16 frames.
// Sound out: PCM16 at 24 kHz, scheduled back to back on one AudioContext. Speaking over the
// answer (the server's voice detection) stops it at once and trims what was not heard from the
// model's memory of it (conversation.item.truncate).

export const LIVE_MODEL = "grok-voice-latest";
const API = "https://api.x.ai/v1";
const WSS = "wss://api.x.ai/v1/realtime";
export const HOLD_MS = 1500;
const OUT_RATE = 24000, IN_RATE = 16000;

/** A client secret for the browser's socket, minted with the practitioner's key (five minutes to connect). */
export async function clientSecret(key, { seconds = 300, fetchImpl = fetch } = {}) {
  let res;
  try { res = await fetchImpl(API + "/realtime/client_secrets", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ expires_after: { seconds } }) }); }
  catch { throw new Error("xAI could not be reached. Check the connection."); }
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new Error("xAI refused the key. Check that it is complete and still active.");
  if (!res.ok) throw new Error(j.error?.message || (typeof j.error === "string" ? j.error : "") || `xAI answered ${res.status}.`);
  const v = j.value || j.client_secret?.value;
  if (!v) throw new Error("xAI gave no session token.");
  return v;
}

const b64 = buf => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
function toPcm16(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) { const x = Math.max(-1, Math.min(1, f32[i])); out[i] = x < 0 ? x * 0x8000 : x * 0x7fff; }
  return out.buffer;
}
function fromPcm16(buf) {
  const i16 = new Int16Array(buf.byteLength >> 1 << 1 === buf.byteLength ? buf : buf.slice(0, buf.byteLength - 1));
  const f = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 0x8000;
  return f;
}

/**
 * One live conversation. `onEvent(ev)`:
 *   { type: "ready" }                               connected and configured
 *   { type: "phase", phase }                        "listening" | "hearing" | "thinking" | "speaking"
 *   { type: "heard", text, itemId }                 the practitioner's words, written out by the server
 *   { type: "said", text, status }                  what Lodestone said in one answer (status: completed | cancelled | incomplete)
 *   { type: "tool", name, args, callId }            a tool call: answer with toolResult()
 *   { type: "level", level }                        the microphone's level, for the meter
 *   { type: "error", message } / { type: "closed" }
 */
export class LiveSession {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent; this.ws = null; this.ctx = null; this.node = null; this.sink = null;
    this.sources = []; this.nextAt = 0; this.held = []; this.gate = "open"; this.holdT = null;
    this.item = null; this.itemStart = 0; this.inResponse = false; this.said = ""; this.closed = false;
  }

  /**
   * `key`: the xAI key; `stream`: the microphone; `instructions`: Lodestone's system prompt for this session;
   * `voice`: "ara" | "rex"; `lang`: two letters for the transcription; `tools`: function tools; `keyterms`: words to hear right.
   */
  async start({ key, stream, ctx, instructions, voice = "ara", lang = null, tools = [], keyterms = [], fetchImpl, WebSocketImpl = globalThis.WebSocket }) {
    const token = await clientSecret(key, { fetchImpl });
    this.ctx = ctx;
    const ws = this.ws = new WebSocketImpl(`${WSS}?model=${encodeURIComponent(LIVE_MODEL)}`, [`xai-client-secret.${token}`]);
    ws.binaryType = "arraybuffer";
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("xAI did not open the conversation in time.")), 15000);
      ws.onopen = () => { clearTimeout(to); resolve(); };
      ws.onerror = () => { clearTimeout(to); reject(new Error("The connection to xAI failed.")); };
      ws.onclose = e => { clearTimeout(to); reject(new Error(e.reason || "xAI closed the connection.")); };
    });
    ws.onmessage = e => this.onMessage(e.data);
    ws.onclose = e => { if (!this.closed) { this.closed = true; this.stopAudio(); this.onEvent({ type: "error", message: e.reason || "xAI closed the conversation." }); } this.onEvent({ type: "closed" }); };
    ws.onerror = () => {};
    const configured = new Promise((resolve, reject) => { this.onConfigured = resolve; this.onRefused = reject; setTimeout(() => reject(new Error("xAI did not accept the session's settings.")), 15000); });
    this.send({ type: "session.update", session: {
      instructions, voice,
      turn_detection: { type: "server_vad" },
      audio: {
        input: { format: { type: "audio/pcm", rate: IN_RATE }, transport: "binary", transcription: { ...(lang ? { language_hint: lang } : {}), ...(keyterms.length ? { keyterms: keyterms.slice(0, 100).map(k => String(k).slice(0, 50)) } : {}) } },
        output: { format: { type: "audio/pcm", rate: OUT_RATE }, transport: "binary" },
      },
      // Both shapes of a function tool: the protocol's own (name at the top) and the schema's (under `function`).
      tools: tools.map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, function: { name: t.name, description: t.description, parameters: t.parameters } })),
    } });
    await configured;
    // The microphone, at 16 kHz, through the same worklet as Lodestone's own turn detector.
    await ctx.audioWorklet.addModule(new URL("./turn-worklet.js", import.meta.url));
    this.node = new AudioWorkletNode(ctx, "turn-tap");
    this.sink = ctx.createGain(); this.sink.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(this.node); this.node.connect(this.sink).connect(ctx.destination);
    const ch = new MessageChannel();
    this.node.port.postMessage({ port: ch.port1 }, [ch.port1]);
    let lv = 0, n = 0;
    ch.port2.onmessage = m => {
      const f = m.data; if (!f?.length || this.closed || this.ws?.readyState !== 1) return;
      this.ws.send(toPcm16(f));
      let s = 0; for (const x of f) s += x * x; lv = Math.max(lv * 0.8, Math.sqrt(s / f.length));
      if (++n % 3 === 0) this.onEvent({ type: "level", level: lv });
    };
    this.port = ch.port2;
    this.onEvent({ type: "ready" });
    this.onEvent({ type: "phase", phase: "listening" });
  }

  send(obj) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj)); }

  onMessage(data) {
    if (data instanceof ArrayBuffer) { this.audio(fromPcm16(data)); return; }
    let ev; try { ev = JSON.parse(data); } catch { return; }
    switch (ev.type) {
      case "session.updated": this.onConfigured?.(); this.onConfigured = null; break;
      case "error": {
        const m = ev.error?.message || ev.error?.type || "xAI reported an error.";
        if (this.onConfigured) { this.onRefused?.(new Error(m)); this.onConfigured = null; }
        // Stopping an answer already over, or trimming one already gone, is not worth a word to the practitioner.
        else if (/cancel|no active response|truncat|not found/i.test(m)) this.onEvent({ type: "note", message: m });
        else this.onEvent({ type: "error", message: m });
        break;
      }
      case "input_audio_buffer.speech_started":
        // They speak: whatever Lodestone was saying stops now, and its memory keeps only what was heard.
        this.interrupt();
        this.gate = "held";   // the next answer waits for this turn's words to be checked
        this.onEvent({ type: "phase", phase: "hearing" });
        break;
      case "input_audio_buffer.speech_stopped":
        this.onEvent({ type: "phase", phase: "thinking" });
        clearTimeout(this.holdT);
        this.holdT = setTimeout(() => { if (this.gate === "held") this.release(); }, HOLD_MS);
        break;
      case "conversation.item.input_audio_transcription.completed":
        this.onEvent({ type: "heard", text: String(ev.transcript || "").trim(), itemId: ev.item_id });
        break;
      case "response.created": this.inResponse = true; this.said = ""; break;
      case "response.output_item.added": if (ev.item?.type === "message" || ev.item?.role === "assistant") { this.item = ev.item?.id || ev.item_id || null; this.itemStart = 0; } break;
      case "response.output_audio.delta": case "response.audio.delta": if (ev.delta) this.audio(fromPcm16(unb64(ev.delta))); break;
      case "response.output_audio_transcript.delta": this.said += ev.delta || ""; break;
      case "response.function_call_arguments.done": {
        let args = {}; try { args = JSON.parse(ev.arguments || "{}"); } catch {}
        this.onEvent({ type: "tool", name: ev.name, args, callId: ev.call_id });
        break;
      }
      case "response.done": {
        this.inResponse = false;
        const st = ev.response?.status || "completed";
        if (this.said.trim()) this.onEvent({ type: "said", text: this.said.trim(), status: st });
        this.said = "";
        break;
      }
    }
  }

  /** Assistant audio: scheduled back to back, or kept while the turn is being checked. */
  audio(f32) {
    if (!f32.length || this.closed) return;
    if (this.gate === "dropping") return;
    if (this.gate === "held") { this.held.push(f32); return; }
    this.play(f32);
  }
  play(f32) {
    const c = this.ctx, buf = c.createBuffer(1, f32.length, OUT_RATE);
    buf.copyToChannel(f32, 0);
    const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination);
    const at = Math.max(c.currentTime + 0.03, this.nextAt);
    if (!this.itemStart) this.itemStart = at;
    src.start(at); this.nextAt = at + buf.duration;
    this.sources.push(src); src.onended = () => { this.sources = this.sources.filter(s => s !== src); if (!this.sources.length && !this.inResponse) this.onEvent({ type: "phase", phase: "listening" }); };
    this.onEvent({ type: "phase", phase: "speaking" });
  }
  /** The turn passed the checks: what was held plays, and what follows plays as it comes. */
  release() { clearTimeout(this.holdT); if (this.gate !== "held") return; this.gate = "open"; const h = this.held; this.held = []; for (const f of h) this.play(f); }
  /** The turn was marked: nothing of this answer is heard, and the answer is stopped. */
  drop() {
    clearTimeout(this.holdT); this.gate = "dropping"; this.held = [];
    this.stopAudio();
    if (this.inResponse) this.send({ type: "response.cancel" });
  }
  /** Ready for the next turn after a drop. */
  reopen() { this.gate = "open"; }
  stopAudio() { for (const s of this.sources) { try { s.onended = null; s.stop(); } catch {} } this.sources = []; this.nextAt = 0; }
  /** Speaking over the answer: it stops, and the model's memory of it ends where it was heard. */
  interrupt() {
    const playing = this.sources.length > 0;
    if (playing && this.item && this.itemStart) {
      const heardMs = Math.max(0, Math.round((this.ctx.currentTime - this.itemStart) * 1000));
      this.send({ type: "conversation.item.truncate", item_id: this.item, content_index: 0, audio_end_ms: heardMs });
    }
    if (this.inResponse) this.send({ type: "response.cancel" });
    this.stopAudio(); this.held = []; this.itemStart = 0;
  }
  /** A tool's result, then the answer goes on. */
  toolResult(callId, output) {
    this.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: typeof output === "string" ? output : JSON.stringify(output) } });
    this.send({ type: "response.create" });
  }
  close() {
    if (this.closed) return; this.closed = true;
    clearTimeout(this.holdT); this.stopAudio();
    try { this.port?.close(); } catch {}
    try { this.node?.disconnect(); } catch {}
    try { this.ws?.close(1000, "ended"); } catch {}
  }
}

export const _test = { toPcm16, fromPcm16, b64, unb64 };
