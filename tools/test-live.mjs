// test-live.mjs — the live conversation (app/js/live.js) against a fake xAI socket and a fake audio clock.
// node tools/test-live.mjs "$PWD/app/js"
const dir = process.argv[2];
let now = 0; const starts = [];
class FakeCtx { constructor(){ this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  get currentTime(){ return now; }
  createBuffer(ch, n, rate){ return { duration: n / rate, copyToChannel(){} }; }
  createBufferSource(){ return { connect(){}, start(at){ starts.push({ at, dur: this.buffer.duration }); this.at = at; }, stop(){ this.stopped = true; } }; }
  createGain(){ return { gain: { value: 1 }, connect(){ return { connect(){} }; } }; }
  createMediaStreamSource(){ return { connect(){} }; } }
globalThis.AudioWorkletNode = class { constructor(){ this.port = { postMessage(){} }; } connect(){ return { connect(){} }; } disconnect(){} };
globalThis.atob = s => Buffer.from(s, "base64").toString("binary"); globalThis.btoa = s => Buffer.from(s, "binary").toString("base64");
const sent = []; let sock;
class FakeWS { constructor(url, protos){ this.url = url; this.protos = protos; this.readyState = 0; sock = this; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 5); }
  send(d){ sent.push(typeof d === "string" ? JSON.parse(d) : { binary: d.byteLength }); const j = typeof d === "string" ? JSON.parse(d) : null; if (j?.type === "session.update") setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "session.updated" }) }), 5); }
  close(){ this.readyState = 3; } server(o){ this.onmessage({ data: typeof o === "string" || o instanceof ArrayBuffer ? o : JSON.stringify(o) }); } }
const fetchImpl = async (url, init) => ({ ok: true, status: 200, json: async () => ({ value: "eph_123", expires_at: 0, _url: url, _auth: init.headers.Authorization }) });
const { LiveSession, HOLD_MS } = await import(dir + "/live.js");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
const evs = []; const s = new LiveSession(e => evs.push(e));
await s.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "You are Lodestone.", voice: "ara", lang: "fr", tools: [{ name: "search_corpus", description: "d", parameters: { type: "object", properties: { query: { type: "string" } } } }], keyterms: ["Harmonism"], fetchImpl, WebSocketImpl: FakeWS });
t(sock.protos[0] === "xai-client-secret.eph_123" && /model=grok-voice-latest/.test(sock.url), "the socket opens with the ephemeral secret, never the key");
const su = sent.find(x => x.type === "session.update")?.session;
t(su && su.instructions === "You are Lodestone." && su.voice === "ara" && su.turn_detection.type === "server_vad" && su.audio.input.format.rate === 16000 && su.audio.output.format.rate === 24000 && su.audio.input.transcription.language_hint === "fr", "session settings");
t(su.tools[0].name === "search_corpus" && su.tools[0].function.name === "search_corpus", "the tool in both shapes");
t(evs.some(e => e.type === "ready"), "ready");
const pcm = n => new Int16Array(n).fill(1000).buffer;
// a turn: held until checked, then released
sock.server({ type: "input_audio_buffer.speech_started" }); sock.server({ type: "input_audio_buffer.speech_stopped" });
sock.server({ type: "response.created" }); sock.server({ type: "response.output_item.added", item: { id: "it1", type: "message" } });
sock.server(pcm(2400)); sock.server(pcm(2400));
t(starts.length === 0 && s.held.length === 2, "audio held while the turn is checked");
sock.server({ type: "conversation.item.input_audio_transcription.completed", transcript: "Tu es là ?", item_id: "u1" });
t(evs.some(e => e.type === "heard" && e.text === "Tu es là ?"), "the words reach Lodestone");
s.release();
t(starts.length === 2 && Math.abs(starts[1].at - (starts[0].at + starts[0].dur)) < 1e-9, "released: played back to back");
sock.server({ type: "response.output_audio_transcript.delta", delta: "Oui, je suis là." }); sock.server({ type: "response.done", response: { status: "completed" } });
t(evs.some(e => e.type === "said" && e.text === "Oui, je suis là." && e.status === "completed"), "what was said is reported");
// interruption: truncate at what was heard, cancel the running answer
starts.length = 0; sent.length = 0; now = 1.0;
sock.server({ type: "response.created" }); sock.server({ type: "response.output_item.added", item: { id: "it2", type: "message" } });
s.reopen(); s.gate = "open"; sock.server(pcm(24000)); // one second, starts at 1.03
now = 1.43; sock.server({ type: "input_audio_buffer.speech_started" });
const tr = sent.find(x => x.type === "conversation.item.truncate"), cancel = sent.find(x => x.type === "response.cancel");
t(tr && tr.item_id === "it2" && Math.abs(tr.audio_end_ms - 400) <= 1 && cancel, "speaking over it: trimmed to what was heard (" + tr?.audio_end_ms + " ms) and cancelled");
t(s.sources.length === 0, "the voice stops at once");
// a marked turn: dropped, never heard
starts.length = 0; sent.length = 0;
sock.server({ type: "input_audio_buffer.speech_stopped" }); sock.server({ type: "response.created" }); sock.server(pcm(2400));
s.drop(); sock.server(pcm(2400));
t(starts.length === 0 && sent.some(x => x.type === "response.cancel"), "a marked turn: nothing heard, the answer cancelled");
// hold timeout releases on its own
s.reopen(); sock.server({ type: "input_audio_buffer.speech_started" }); sock.server({ type: "input_audio_buffer.speech_stopped" }); sock.server(pcm(2400));
await new Promise(r => setTimeout(r, HOLD_MS + 100));
t(starts.length === 1, "no transcript in time: released after " + HOLD_MS + " ms");
// tool call
sent.length = 0;
sock.server({ type: "response.function_call_arguments.done", name: "search_corpus", arguments: '{"query":"Logos"}', call_id: "c1" });
const tool = evs.find(e => e.type === "tool");
t(tool && tool.args.query === "Logos" && tool.callId === "c1", "a tool call reaches Lodestone");
s.toolResult("c1", "passages");
t(sent[0]?.item?.type === "function_call_output" && sent[0].item.call_id === "c1" && sent[1]?.type === "response.create", "the result goes back and the answer goes on");
// harmless errors are notes, not errors
evs.length = 0; sock.server({ type: "error", error: { message: "Cancellation failed: no active response found" } });
t(evs[0]?.type === "note", "a harmless error stays a note");
// microphone frames go out as PCM16
sent.length = 0; s.port.onmessage({ data: new Float32Array(512).fill(0.1) });
t(sent[0]?.binary === 1024, "the microphone goes out as raw PCM16");
s.close();
console.log(`${ok} passed, ${bad} failed`);
