// live.js — a conversation by voice with a speech-to-speech model (December 8, 2026).
//
// Lodestone's own conversation by voice is a cascade: it hears the end of a turn, writes the
// words out, asks the model, and reads the answer aloud. A speech-to-speech model hears the
// voice and answers in voice, so it answers within a fraction of
// a second and hears how something was said. This is that path, opt-in (Settings → Spoken
// replies → Conversation by voice → Live), on xAI's Grok Voice under the practitioner's own
// xAI key: wss://api.x.ai/v1/realtime, a clone of OpenAI's Realtime protocol, authenticated in
// the browser by a short-lived client secret minted with the key (the key itself never goes
// into the socket).
//
// What it changes, said plainly to the practitioner where it is chosen (main.js):
//   the voice itself goes to xAI, not only the text of the answer;
//   the model answers before Lodestone has read the words, and its answer plays at once: nothing
//   is held (December 8, 2026: fluidity first). The turn's transcript is checked as soon as
//   it comes, against the crisis gate, the care layer, witness mode and the situation notes
//   (main.js liveHeard); a turn they mark is cut short where it is and answered in writing by the
//   full pipeline, with the crisis line.
//   Grok Voice was run through the fidelity suite on December 8, 2026 as Live opens it: 0.74 without the
//   corpus tool (positions 0.89, as DeepSeek V4.1 Flash), 0.81 with it; its misses were short answers
//   dropping a qualifier and invented medical detail, which LIVE_BLOCK now addresses (main.js).
//
// Sound in: the microphone at 16 kHz through turn-worklet.js, sent as raw PCM16 frames.
// Sound out: PCM16 at 24 kHz, scheduled back to back on one AudioContext. Speaking over the
// answer (the server's voice detection) stops it at once and trims what was not heard from the
// model's memory of it (conversation.item.truncate).

export const LIVE_MODEL = "grok-voice-latest";
const API = "https://api.x.ai/v1";
const WSS = "wss://api.x.ai/v1/realtime";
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

/** The words of a transcript as far as its voice was heard (a share of its length), marked as cut. */
function heardPart(text, share) {
  if (!(share < 0.98)) return text;
  const words = text.split(/\s+/).filter(Boolean);
  const n = Math.max(0, Math.round(words.length * Math.max(0, share)));
  return n ? words.slice(0, n).join(" ").replace(/[,;:.!?…]*$/, "") + "…" : "";
}

// "Let me check that article", and the turn ends there with no search called: the person waited for an answer that was
// never coming until they asked again (December 24, 2026). Read on the last sentence of a short answer, never a question.
const PROMISE = /(?:let me|i'll|i will|i'm going to|allow me to) (?:just |quickly )?(?:check|look|see|find|search|pull|read|open|consult)|(?:one|just a|give me a) (?:moment|second|sec|minute)|^(?:checking|looking)|je (?:regarde|vérifie|cherche|consulte)|(?:laisse|laissez)[- ]moi (?:\S+ )?(?:regarder|vérifier|voir|chercher|consulter)|je vais (?:\S+ )?(?:regarder|vérifier|voir|chercher|consulter)|un (?:instant|momento?|attimo)|(?:déjame|dejame|déjeme|voy a) (?:ver|buscar|mirar|comprobar|consultar|revisar)|deixa-?(?: ?me)? (?:ver|procurar|verificar)|vou (?:ver|procurar|verificar)|einen (?:moment|augenblick)|ich (?:schaue|sehe|prüfe|suche)|lass mich (?:\S+ )?(?:nachsehen|nachschauen|schauen|sehen|prüfen)|fammi (?:vedere|controllare|cercare)|(?:دعني|دعيني|سأ)\s?(?:أتحقق|أبحث|أنظر|أرى|تحقق|بحث|نظر)|لحظة/i;
export function promisesToLook(said) {
  const s = String(said || "").replace(/’/g, "'").trim();
  if (!s || s.split(/\s+/).length > 16 || /[?؟]\s*$/.test(s)) return false;
  return PROMISE.test(s.split(/(?<=[.!…])\s+/).pop().trim());
}
const LOOK_NOW = "\n\n<look_now>\nYou have just told the person that you would look, and called nothing. Call search_corpus now, then answer them from what it returns. Do not announce it again. If nothing needs looking up, go straight on to the answer.\n</look_now>";

const joinSaid = (a, b) => [a, b].filter(Boolean).join(" ");

/** Grok Voice's voices, as xAI lists them for this key: [{ voice_id, name, language }]. */
export async function liveVoices(key, { fetchImpl = fetch } = {}) {
  let res;
  try { res = await fetchImpl(API + "/tts/voices", { headers: { Authorization: `Bearer ${key}` } }); }
  catch { throw new Error("xAI could not be reached. Check the connection."); }
  if (res.status === 401 || res.status === 403) throw new Error("xAI refused the key. Check that it is complete and still active.");
  if (!res.ok) throw new Error(`xAI answered ${res.status}.`);
  const j = await res.json().catch(() => ({}));
  return (Array.isArray(j.voices) ? j.voices : []).filter(v => v?.voice_id).map(v => ({ voice_id: String(v.voice_id), name: String(v.name || v.voice_id), language: v.language || null }));
}

/** A short line in one voice, to hear it before choosing it (MP3). */
export async function voiceSample(key, voiceId, text, lang = "en", { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(API + "/tts", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice_id: voiceId, language: lang || "auto", output_format: { codec: "mp3", sample_rate: 24000, bit_rate: 64000 } }) });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "xAI refused the key." : `xAI answered ${res.status}.`);
  // The audio itself, or JSON carrying it in base64.
  if (/json/i.test(res.headers?.get?.("content-type") || "")) {
    const j = await res.json(); if (!j.audio) throw new Error("xAI gave no audio.");
    return new Blob([Uint8Array.from(atob(j.audio), c => c.charCodeAt(0))], { type: j.content_type || "audio/mpeg" });
  }
  return res.blob();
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
 *   { type: "phase", phase }                        "listening" | "hearing" | "thinking" | "looking" | "speaking"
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
    // One answer can span several responses: a word while it looks, the search, then the answer. It is kept whole.
    this.turnSaid = ""; this.calls = 0; this.createAfter = false; this.respAudio = 0; this.heard = null; this.pending = null; this.dropped = false;
    this.turn = 0; this.callTurn = new Map();
    // A search owes an answer (December 24, 2026): until it is given, a noise, an empty reply or a lost request is followed
    // by asking for it again, `tries` times at most, once nothing has come for `watchMs`.
    this.owed = false; this.tries = 0; this.nudged = false; this.hearing = false; this.watchT = null; this.watchMs = 3500;
  }

  /**
   * `key`: the xAI key; `stream`: the microphone; `instructions`: Lodestone's system prompt for this session;
   * `voice`: "ara" | "rex"; `lang`: two letters for the transcription; `tools`: function tools; `keyterms`: words to hear right.
   */
  async start({ key, stream, ctx, instructions, voice = "ara", lang = null, tools = [], keyterms = [], fetchImpl, WebSocketImpl = globalThis.WebSocket }) {
    const token = await clientSecret(key, { fetchImpl });
    this.ctx = ctx; this.instructions = instructions;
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
    this.src = ctx.createMediaStreamSource(stream); this.src.connect(this.node); this.node.connect(this.sink).connect(ctx.destination);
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
      case "session.updated": this.onConfigured?.(); this.onConfigured = null; this.updating = false; break;
      case "error": {
        const m = ev.error?.message || ev.error?.type || "xAI reported an error.";
        if (this.onConfigured) { this.onRefused?.(new Error(m)); this.onConfigured = null; }
        // New instructions refused mid-conversation: the conversation goes on under the ones it has.
        else if (this.updating) { this.updating = false; this.onEvent({ type: "note", message: `instructions not updated: ${m}` }); }
        // Stopping an answer already over, or trimming one already gone, is not worth a word to the practitioner.
        else if (/cancel|active response|truncat|not found/i.test(m)) this.onEvent({ type: "note", message: m });
        else this.onEvent({ type: "error", message: m });
        break;
      }
      case "input_audio_buffer.speech_started":
        // They speak: whatever Lodestone was saying stops now, and its memory keeps only what was heard.
        this.interrupt();
        // A new turn: a search still running for the last one goes back without an answer after it.
        this.turn++; this.turnSaid = ""; this.createAfter = false; this.nudged = false;
        this.hearing = true; clearTimeout(this.watchT);
        this.gate = "open";
        this.onEvent({ type: "phase", phase: "hearing" });
        break;
      case "input_audio_buffer.speech_stopped":
        this.hearing = false; this.watch();   // words are answered by the server itself; a noise is not
        this.onEvent({ type: "phase", phase: "thinking" });
        break;
      case "conversation.item.input_audio_transcription.completed":
        this.onEvent({ type: "heard", text: String(ev.transcript || "").trim(), itemId: ev.item_id });
        break;
      case "response.created": clearTimeout(this.watchT); this.inResponse = true; this.said = ""; this.calls = 0; this.respAudio = 0; this.heard = null; break;
      case "response.output_item.added": if (ev.item?.type === "message" || ev.item?.role === "assistant") { this.item = ev.item?.id || ev.item_id || null; this.itemStart = 0; } break;
      case "response.output_audio.delta": case "response.audio.delta": if (ev.delta) this.audio(fromPcm16(unb64(ev.delta))); break;
      case "response.output_audio_transcript.delta": this.said += ev.delta || ""; break;
      case "response.function_call_arguments.done": {
        let args = {}; try { args = JSON.parse(ev.arguments || "{}"); } catch {}
        this.calls++; this.callTurn.set(ev.call_id, this.turn);
        if (ev.name === "search_corpus") { this.owed = true; this.tries = 0; }
        this.onEvent({ type: "tool", name: ev.name, args, callId: ev.call_id });
        break;
      }
      case "response.done": {
        this.inResponse = false;
        const st = ev.response?.status || "completed";
        // What was cut off is kept as far as it was heard, not as far as it was written.
        let said = this.said.trim();
        if (this.heard != null && this.respAudio > 0) said = heardPart(said, this.heard / this.respAudio);
        this.said = ""; this.heard = null;
        if (this.calls && st !== "cancelled") {
          // A tool was called: the answer goes on in the next response, once its result is in.
          this.turnSaid = joinSaid(this.turnSaid, said);
          if (this.createAfter) { this.createAfter = false; this.create(); }
          if (!this.sources.length) this.rest();
          break;
        }
        this.createAfter = false;
        if (st === "completed" && !this.owed && !this.nudged && promisesToLook(said)) {
          // It said it would look and called nothing: it is made to look now, once a turn, and what it said is kept with the answer.
          this.nudged = true; this.turnSaid = joinSaid(this.turnSaid, said);
          this.send({ type: "response.create", response: { instructions: (this.instructions || "") + LOOK_NOW } });
          break;
        }
        if (this.owed) {
          if (st === "completed" && (said || this.respAudio > 0)) this.owed = false;
          else this.watch();   // nothing was said, or it was cut off: asked for again unless new words are answered first
        }
        const prefix = this.turnSaid; this.turnSaid = "";
        // Written faster than it is spoken: kept once it has been heard, or as far as it was heard if cut off.
        if (this.sources.length && st === "completed") { this.pending = { prefix, said, total: this.respAudio, start: this.itemStart }; break; }
        this.emitSaid(joinSaid(prefix, said), st);
        if (!this.sources.length) this.rest();
        break;
      }
    }
  }

  /** Assistant audio: scheduled back to back as it comes (nothing is held; a marked turn is dropped). */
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
    // A little cushion where the voice starts, or starts again after the network fell behind, so it does not stutter.
    const fresh = this.nextAt <= c.currentTime;
    const at = fresh ? c.currentTime + (this.sources.length || this.itemStart ? 0.06 : 0.09) : this.nextAt;
    if (!this.itemStart) this.itemStart = at;
    src.start(at); this.nextAt = at + buf.duration; this.respAudio += buf.duration;
    this.sources.push(src); src.onended = () => {
      this.sources = this.sources.filter(s => s !== src);
      if (this.sources.length || this.inResponse) return;
      this.flush("completed");
      this.rest();
    };
    this.onEvent({ type: "phase", phase: "speaking" });
  }
  /** Quiet: listening, or still looking for the answer a search owes. */
  rest() { if (!this.hearing) this.onEvent({ type: "phase", phase: this.owed ? "looking" : "listening" }); }
  /** Asks for the answer, and watches that it comes. */
  create() { this.send({ type: "response.create" }); this.watch(); }
  watch() {
    clearTimeout(this.watchT);
    if (!this.owed || this.closed) return;
    this.watchT = setTimeout(() => {
      if (this.closed || !this.owed || this.inResponse || this.hearing || this.callTurn.size) return;   // a search still running asks when it is done
      if (this.tries >= 2) { this.owed = false; if (!this.sources.length) this.rest(); this.onEvent({ type: "note", message: "a search was left without an answer" }); return; }
      this.tries++; this.onEvent({ type: "note", message: "the answer to a search is asked for again" });
      this.create();
    }, this.watchMs);
  }
  /** The turn passed the checks: what was held plays, and what follows plays as it comes. */
  release() { clearTimeout(this.holdT); if (this.gate !== "held") return; this.gate = "open"; const h = this.held; this.held = []; for (const f of h) this.play(f); }
  /** The turn was marked: nothing of this answer is heard, and the answer is stopped. */
  drop() {
    clearTimeout(this.holdT); this.gate = "dropping"; this.held = [];
    this.dropped = true; this.owed = false; clearTimeout(this.watchT); this.pending = null; this.turnSaid = ""; this.said = "";
    this.stopAudio();
    if (this.inResponse) this.send({ type: "response.cancel" });
  }
  /** Ready for the next turn after a drop. */
  reopen() { this.gate = "open"; }
  stopAudio() { for (const s of this.sources) { try { s.onended = null; s.stop(); } catch {} } this.sources = []; this.nextAt = 0; }
  emitSaid(text, status) { if (text) this.onEvent({ type: "said", text, status }); }
  /** The answer written and playing, kept: whole, or (`cut`) as far as it was heard. */
  flush(status = "completed", cut = false) {
    const p = this.pending; if (!p) return; this.pending = null;
    const said = cut && p.total > 0 && this.ctx ? heardPart(p.said, Math.max(0, this.ctx.currentTime - p.start) / p.total) : p.said;
    this.emitSaid(joinSaid(p.prefix, said), status);
  }
  /** Speaking over the answer: it stops, and the model's memory of it ends where it was heard. */
  interrupt() {
    this.flush("cancelled", true);
    const playing = this.sources.length > 0;
    if (playing && this.item && this.itemStart) {
      const heardMs = Math.max(0, Math.round((this.ctx.currentTime - this.itemStart) * 1000));
      this.send({ type: "conversation.item.truncate", item_id: this.item, content_index: 0, audio_end_ms: heardMs });
      this.heard = heardMs / 1000;
    }
    if (this.inResponse) this.send({ type: "response.cancel" });
    this.stopAudio(); this.held = []; this.itemStart = 0;
  }
  /** A tool's result, then the answer goes on. */
  toolResult(callId, output) {
    this.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: typeof output === "string" ? output : JSON.stringify(output) } });
    const stale = this.callTurn.has(callId) && this.callTurn.get(callId) !== this.turn; this.callTurn.delete(callId);
    if (stale) { this.watch(); return; }   // they spoke since: what they said now is answered, not the old question; a noise is not, and the watch asks
    if (this.callTurn.size) return;   // another search of this turn is still running: one answer, after both
    // A new response cannot start while the one that called the tool is still open: it starts when that one is done.
    if (this.inResponse) this.createAfter = true; else this.create();
  }
  /** Another microphone stream in place of the first (one that gave no sound). */
  useStream(stream) { if (this.closed || !this.ctx || !this.node) return; try { this.src?.disconnect(); } catch {} this.src = this.ctx.createMediaStreamSource(stream); this.src.connect(this.node); }
  /** New instructions mid-conversation (a change of language); the rest of the session is left as it is. */
  update(instructions) { if (this.closed || !instructions) return; this.updating = true; this.instructions = instructions; this.send({ type: "session.update", session: { instructions } }); }
  close() {
    if (this.closed) return;
    this.flush("cancelled", true);
    this.closed = true;
    clearTimeout(this.holdT); clearTimeout(this.watchT); this.stopAudio();
    try { this.port?.close(); } catch {}
    try { this.src?.disconnect(); } catch {}
    try { this.node?.disconnect(); } catch {}
    try { this.ws?.close(1000, "ended"); } catch {}
  }
}

export const _test = { toPcm16, fromPcm16, b64, unb64, heardPart };
