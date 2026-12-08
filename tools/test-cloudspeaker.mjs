// test-cloudspeaker.mjs — the natural voice played back to back (voicecloud.js CloudSpeaker), with a fake AudioContext and clock.
// node tools/test-cloudspeaker.mjs "$PWD/app/js"
// CloudSpeaker with a fake clock: pieces back to back, gathered while voice is ahead, pause holds time, stop ends.
const t0 = performance.now(); const now = () => (performance.now() - t0) / 1000;
const starts = [];
class FakeCtx { constructor(){ this.state = "running"; this.off = 0; this.susAt = null; this.destination = {}; }
  get currentTime(){ return this.susAt != null ? this.susAt : now() - this.off; }
  suspend(){ this.susAt = this.currentTime; this.state = "suspended"; return Promise.resolve(); }
  resume(){ if (this.susAt != null) { this.off = now() - this.susAt; this.susAt = null; } this.state = "running"; return Promise.resolve(); }
  createBuffer(){ return {}; }
  createBufferSource(){ const ctx = this; return { playbackRate: { value: 1 }, connect(){}, start(at){ starts.push({ at, dur: this.buffer?.duration, text: this.buffer?.text }); }, stop(){} }; }
  async decodeAudioData(ab){ const text = new TextDecoder().decode(ab); return { duration: text.length / 15, text }; } }
globalThis.AudioContext = FakeCtx; globalThis.Audio = class { play(){ return Promise.resolve(); } pause(){} };
globalThis.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
const reqs = [];
globalThis.fetch = async (u, i) => { const input = JSON.parse(i.body).input; reqs.push(input); await new Promise(r => setTimeout(r, 120)); return { ok: true, status: 200, blob: async () => new Blob([input]) }; };
const { CloudSpeaker } = await import(process.argv[2] + "/voicecloud.js");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
const states = []; const cs = new CloudSpeaker((on) => states.push(on), e => console.log("err", e));
cs.prime(); starts.length = 0; cs.start({ provider: "openrouter", ctx: { key: "k" }, lang: "fr" });
const sentences = ["Oui, c'est une question qui demande un peu de place pour y répondre. ", "Le souffle vient d'abord. ", "Puis le corps suit, et le reste s'ordonne. ", "La nuit compte aussi. ", "Enfin, la lumière du matin règle l'horloge. "];
let text = "";
for (const s of sentences) { for (const w of s.split(/(?<= )/)) { text += w; cs.feed(text); await new Promise(r => setTimeout(r, 40)); } }
cs.feed(text, true);
const t1 = Date.now(); while (cs.active && Date.now() - t1 < 15000) await new Promise(r => setTimeout(r, 50));
t(!cs.active && states.at(-1) === false, "finishes after the last piece is heard");
t(starts.length >= 2, "several pieces: " + starts.length);
let gaps = []; for (let i = 1; i < starts.length; i++) gaps.push(starts[i].at - (starts[i - 1].at + starts[i - 1].dur));
t(gaps.every(g => Math.abs(g) < 0.06 || g > 0), "no overlap");
const holes = gaps.filter(g => g > 0.06);
console.log("pieces:", starts.map(s => JSON.stringify(s.text.slice(0, 30))).join(" | "));
console.log("gaps between pieces (s):", gaps.map(g => g.toFixed(3)).join(", "), "| requests:", reqs.length);
t(holes.length === 0, "back to back, no hole: " + holes.map(g => g.toFixed(2)));
t(reqs.length < sentences.length + 1, `gathered: ${reqs.length} requests for ${sentences.length} sentences`);
// pause holds, resume finishes, stop ends at once
starts.length = 0; cs.start({ provider: "openrouter", ctx: { key: "k" }, lang: "fr" });
cs.feed("Une phrase assez longue pour durer quelques secondes au moins. Et une autre encore. ", true);
await new Promise(r => setTimeout(r, 400)); cs.pause(); const at = cs.ctx.currentTime; await new Promise(r => setTimeout(r, 500));
t(cs.active && Math.abs(cs.ctx.currentTime - at) < 0.001, "paused: time stands still, still active");
cs.resume(); await new Promise(r => setTimeout(r, 200)); cs.stop();
t(!cs.active && cs.queue.length === 0, "stop ends at once");
console.log(`${ok} passed, ${bad} failed`);
