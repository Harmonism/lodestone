// test-turn.mjs — the turn detector (app/js/turn-core.js) on recorded turns, with the models the app ships.
// node tools/test-turn.mjs <silero.onnx> <smart-turn.onnx> <clips dir with labels.json and <id>.f32 at 16 kHz>
// Each clip is streamed in 20 ms pieces with 2.8 s of silence after it, as the microphone would give it.
// A finished turn should end soon after its last word; an unfinished one (cut mid-sentence) should be waited for.
import ort from "onnxruntime-node";
import fs from "fs";
const [silPath, stPath, dir, corePath = "../app/js/turn-core.js"] = process.argv.slice(2);
const { TurnCore, RATE } = await import(new URL(corePath, import.meta.url).href);
const sil = await ort.InferenceSession.create(silPath), st = await ort.InferenceSession.create(stPath);
const sr = new ort.Tensor("int64", BigInt64Array.from([16000n]), []);
const L = JSON.parse(fs.readFileSync(`${dir}/labels.json`));

async function run(audio, withModels) {
  let state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
  const vad = async x => { const o = await sil.run({ input: new ort.Tensor("float32", x, [1, x.length]), state, sr }); state = o.stateN; return o.output.data[0]; };
  const turn = async w => (await st.run({ audio: new ort.Tensor("float32", w, [1, 128000]) })).probability.data[0];
  const evs = []; let t = 0;
  const rec = e => { if (e.type === "vad") { if (e.run > 0 && t <= audio.length / RATE * 1000 + 40) evs.push({ type: "word", t }); } else evs.push({ ...e, t }); };
  const core = new TurnCore(withModels ? { vad, turn, onEvent: rec } : { onEvent: rec });
  const all = new Float32Array(audio.length + Math.round(2.8 * RATE)); all.set(audio);
  for (let i = 0; i < all.length; i += 320) { t = (i + 320) / RATE * 1000; await core.push(all.subarray(i, i + 320)); }
  return evs;
}
const stats = {};
for (const mode of ["models", "level"]) {
  const s = stats[mode] = { fin: [], cutIn: 0, unfinished: 0, split: 0, none: 0, splits: [] };
  for (const l of L) {
    const b = fs.readFileSync(`${dir}/${l.id}.f32`); const a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const evs = await run(a, mode === "models");
    const ends = evs.filter(e => e.type === "end");
    if (!ends.length) { s.none++; continue; }
    if (ends.length > 1) s.split++;
    const last = ends[ends.length - 1];
    // The clip's last word: the last frame the voice detector held as speech, not the clip's end (clips carry their own silence).
    const lastWord = evs.filter(e => e.type === "word").pop()?.t ?? a.length / RATE * 1000;
    if (l.end) s.fin.push(last.t - lastWord);
    else { s.unfinished++; if (mode === "models" ? last.reason === "finished" : true) s.cutIn++; }
    if (ends.length > 1 && s.splits.length < 6) s.splits.push(ends.map(e => `${Math.round(e.t)}:${e.reason}:${Math.round(e.voiced)}`).join(" ") + ` len=${Math.round(a.length / 16)}`);
  }
}
const med = x => { const y = [...x].sort((a, b) => a - b); return y.length ? Math.round(y[y.length >> 1]) : NaN; };
const p90 = x => { const y = [...x].sort((a, b) => a - b); return y.length ? Math.round(y[Math.floor(y.length * 0.9)]) : NaN; };
for (const [m, s] of Object.entries(stats))
  console.log(s.splits.join("\n")),
  console.log(`${m.padEnd(7)} finished turns: reply after median ${med(s.fin)} ms, p90 ${p90(s.fin)} ms (from the clip's end, trailing silence in clips included) | unfinished turns cut in on: ${s.cutIn}/${s.unfinished} | split: ${s.split} | no turn: ${s.none}`);
