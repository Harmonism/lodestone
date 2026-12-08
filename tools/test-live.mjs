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
const { LiveSession } = await import(dir + "/live.js");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
const evs = []; const s = new LiveSession(e => evs.push(e));
await s.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "You are Lodestone.", voice: "ara", lang: "fr", tools: [{ name: "search_corpus", description: "d", parameters: { type: "object", properties: { query: { type: "string" } } } }], keyterms: ["Harmonism"], fetchImpl, WebSocketImpl: FakeWS });
t(sock.protos[0] === "xai-client-secret.eph_123" && /model=grok-voice-latest/.test(sock.url), "the socket opens with the ephemeral secret, never the key");
const su = sent.find(x => x.type === "session.update")?.session;
t(su && su.instructions === "You are Lodestone." && su.voice === "ara" && su.turn_detection.type === "server_vad" && su.audio.input.format.rate === 16000 && su.audio.output.format.rate === 24000 && su.audio.input.transcription.language_hint === "fr", "session settings");
t(su.tools[0].name === "search_corpus" && su.tools[0].function.name === "search_corpus", "the tool in both shapes");
t(evs.some(e => e.type === "ready"), "ready");
const pcm = n => new Int16Array(n).fill(1000).buffer;
// a turn: nothing held, the answer plays the moment it comes, back to back
sock.server({ type: "input_audio_buffer.speech_started" }); sock.server({ type: "input_audio_buffer.speech_stopped" });
sock.server({ type: "response.created" }); sock.server({ type: "response.output_item.added", item: { id: "it1", type: "message" } });
sock.server(pcm(2400)); sock.server(pcm(2400));
t(starts.length === 2 && Math.abs(starts[1].at - (starts[0].at + starts[0].dur)) < 1e-9, "played at once, back to back, before the words are even written out");
sock.server({ type: "conversation.item.input_audio_transcription.completed", transcript: "Tu es là ?", item_id: "u1" });
t(evs.some(e => e.type === "heard" && e.text === "Tu es là ?"), "the words reach Lodestone");
sock.server({ type: "response.output_audio_transcript.delta", delta: "Oui, je suis là." }); sock.server({ type: "response.done", response: { status: "completed" } });
t(!evs.some(e => e.type === "said"), "written faster than spoken: not kept before it is heard");
for (const x of [...s.sources]) x.onended?.();
t(evs.some(e => e.type === "said" && e.text === "Oui, je suis là." && e.status === "completed"), "what was said is reported once heard");
t(evs.at(-1)?.type === "phase" && evs.at(-1).phase === "listening", "then it listens");
// interruption: truncate at what was heard, cancel the running answer
starts.length = 0; sent.length = 0; now = 1.0;
sock.server({ type: "response.created" }); sock.server({ type: "response.output_item.added", item: { id: "it2", type: "message" } });
s.reopen(); s.gate = "open"; sock.server(pcm(24000)); // one second, starts at 1.03
now = 1.43; sock.server({ type: "input_audio_buffer.speech_started" });
const tr = sent.find(x => x.type === "conversation.item.truncate"), cancel = sent.find(x => x.type === "response.cancel");
t(tr && tr.item_id === "it2" && Math.abs(tr.audio_end_ms - Math.round((1.43 - starts[0].at) * 1000)) <= 1 && starts[0].at - 1.0 >= 0.05 && cancel, "speaking over it: trimmed to what was heard (" + tr?.audio_end_ms + " ms) and cancelled");
t(s.sources.length === 0, "the voice stops at once");
// a marked turn: cut short where it is, nothing more of it heard, the answer cancelled
starts.length = 0; sent.length = 0;
sock.server({ type: "input_audio_buffer.speech_stopped" }); sock.server({ type: "response.created" }); sock.server(pcm(2400));
t(starts.length === 1, "it was already playing");
s.drop(); sock.server(pcm(2400));
t(s.sources.length === 0 && starts.length === 1 && sent.some(x => x.type === "response.cancel"), "dropped: the voice stops, the rest is never heard, the answer cancelled");
// tool call
sent.length = 0;
sock.server({ type: "response.function_call_arguments.done", name: "search_corpus", arguments: '{"query":"Logos"}', call_id: "c1" });
const tool = evs.find(e => e.type === "tool");
t(tool && tool.args.query === "Logos" && tool.callId === "c1", "a tool call reaches Lodestone");
s.toolResult("c1", "passages");
t(sent[0]?.item?.type === "function_call_output" && sent[0].item.call_id === "c1" && !sent.some(x => x.type === "response.create"), "the result goes back; no new response while the calling one is open");
sock.server({ type: "response.done", response: { status: "completed" } });
t(sent.at(-1)?.type === "response.create", "the answer goes on once the calling response is done");
// harmless errors are notes, not errors
evs.length = 0; sock.server({ type: "error", error: { message: "Cancellation failed: no active response found" } });
t(evs[0]?.type === "note", "a harmless error stays a note");
// microphone frames go out as PCM16
sent.length = 0; s.port.onmessage({ data: new Float32Array(512).fill(0.1) });
t(sent[0]?.binary === 1024, "the microphone goes out as raw PCM16");
// a whole turn with a search: the word while it looks and the answer are kept as one
{
  const ev2 = []; const s2 = new LiveSession(e => ev2.push(e)); sent.length = 0;
  await s2.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "x", tools: [], fetchImpl, WebSocketImpl: FakeWS });
  const k = sock; now = 5;
  k.server({ type: "input_audio_buffer.speech_started" }); k.server({ type: "input_audio_buffer.speech_stopped" });
  k.server({ type: "response.created" }); k.server({ type: "response.output_item.added", item: { id: "a1", type: "message" } });
  k.server({ type: "response.output_audio_transcript.delta", delta: "Let me check." }); k.server(pcm(2400));
  k.server({ type: "response.function_call_arguments.done", name: "search_corpus", arguments: '{"query":"Wheel"}', call_id: "c9" });
  k.server({ type: "response.done", response: { status: "completed" } });
  t(!ev2.some(e => e.type === "said"), "a tool turn's first words are not kept on their own");
  s2.toolResult("c9", "p");
  t(sent.filter(x => x.type === "response.create").length === 1, "with the calling response done, the answer goes on at once");
  k.server({ type: "response.created" }); k.server({ type: "response.output_item.added", item: { id: "a2", type: "message" } });
  k.server({ type: "response.output_audio_transcript.delta", delta: "Eight pillars, Presence at the centre." }); k.server(pcm(24000));
  k.server({ type: "response.done", response: { status: "completed" } });
  for (const x of [...s2.sources]) x.onended?.();
  const said = ev2.filter(e => e.type === "said");
  t(said.length === 1 && said[0].text === "Let me check. Eight pillars, Presence at the centre.", "kept as one answer, with a space between: " + JSON.stringify(said.map(e => e.text)));
  // spoken over after it was all written: kept as far as it was heard
  ev2.length = 0; sent.length = 0; now = 10;
  k.server({ type: "input_audio_buffer.speech_stopped" });
  k.server({ type: "response.created" }); k.server({ type: "response.output_item.added", item: { id: "a3", type: "message" } });
  k.server({ type: "response.output_audio_transcript.delta", delta: "one two three four five six seven eight nine ten" }); k.server(pcm(48000));
  k.server({ type: "response.done", response: { status: "completed" } });
  const at = s2.sources[0].at; now = at + 0.5;   // a quarter of two seconds heard
  k.server({ type: "input_audio_buffer.speech_started" });
  const cut = ev2.find(e => e.type === "said");
  t(cut && cut.status === "cancelled" && /^one two( three)?…$/.test(cut.text), "spoken over: kept as far as it was heard: " + cut?.text);
  t(sent.some(x => x.type === "conversation.item.truncate" && x.item_id === "a3") && !sent.some(x => x.type === "response.cancel"), "the model's memory trimmed; nothing to cancel, the response was done");
  // ended while it speaks: kept as far as it was heard
  ev2.length = 0; now = 20;
  k.server({ type: "response.created" }); k.server({ type: "response.output_item.added", item: { id: "a4", type: "message" } });
  k.server({ type: "response.output_audio_transcript.delta", delta: "alpha beta gamma delta" }); k.server(pcm(24000));
  k.server({ type: "response.done", response: { status: "completed" } });
  now = s2.sources[0].at + 0.5; s2.close();
  t(ev2.some(e => e.type === "said" && e.text === "alpha beta…"), "ended while speaking: kept as far as it was heard");
  // a marked turn: what was written is not kept
  const ev3 = []; const s3 = new LiveSession(e => ev3.push(e));
  await s3.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "x", tools: [], fetchImpl, WebSocketImpl: FakeWS });
  const k3 = sock; now = 30;
  k3.server({ type: "response.created" }); k3.server({ type: "response.output_item.added", item: { id: "b1", type: "message" } });
  k3.server({ type: "response.output_audio_transcript.delta", delta: "words" }); k3.server(pcm(24000));
  k3.server({ type: "response.done", response: { status: "completed" } });
  s3.drop(); s3.close();
  t(s3.dropped && !ev3.some(e => e.type === "said"), "dropped: nothing of the answer is kept");
  // the response finished after its voice: it listens again
  const ev4 = []; const s4 = new LiveSession(e => ev4.push(e));
  await s4.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "x", tools: [], fetchImpl, WebSocketImpl: FakeWS });
  const k4 = sock; now = 40;
  k4.server({ type: "response.created" }); k4.server({ type: "response.output_item.added", item: { id: "c1", type: "message" } }); k4.server(pcm(2400));
  for (const x of [...s4.sources]) x.onended?.();
  ev4.length = 0;
  k4.server({ type: "response.output_audio_transcript.delta", delta: "ok" }); k4.server({ type: "response.done", response: { status: "completed" } });
  t(ev4.some(e => e.type === "said" && e.text === "ok") && ev4.some(e => e.type === "phase" && e.phase === "listening"), "voice over before the response ends: kept and listening again");
  s4.close();
  // spoken over while it searched: the old question is not answered after the new words
  const ev5 = []; const s5 = new LiveSession(e => ev5.push(e));
  await s5.start({ key: "xai-KEY", stream: {}, ctx: new FakeCtx(), instructions: "x", tools: [], fetchImpl, WebSocketImpl: FakeWS });
  const k5 = sock; sent.length = 0;
  k5.server({ type: "response.created" }); k5.server({ type: "response.output_audio_transcript.delta", delta: "Let me check." });
  k5.server({ type: "response.function_call_arguments.done", name: "search_corpus", arguments: "{}", call_id: "z1" });
  k5.server({ type: "response.done", response: { status: "completed" } });
  k5.server({ type: "input_audio_buffer.speech_started" });
  s5.toolResult("z1", "late");
  t(sent.some(x => x.item?.call_id === "z1") && !sent.some(x => x.type === "response.create"), "a search overtaken by new words: its result goes back, no answer to the old question");
  k5.server({ type: "response.created" }); k5.server({ type: "response.output_audio_transcript.delta", delta: "New answer." }); k5.server({ type: "response.done", response: { status: "completed" } });
  t(ev5.filter(e => e.type === "said").map(e => e.text).join("|") === "New answer.", "the old turn's first words do not run into the new answer");
  s5.close();
  const { _test } = await import(dir + "/live.js");
  t(_test.heardPart("a b c d", 1) === "a b c d" && _test.heardPart("a b, c d", 0.5) === "a b…" && _test.heardPart("a b", 0) === "", "heardPart");
}
s.close();
console.log(`${ok} passed, ${bad} failed`);
