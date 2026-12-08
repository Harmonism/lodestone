// turn-worker.js — the turn detector of a conversation by voice, off the UI thread (December 8, 2026).
// The microphone's sound arrives at 16 kHz from turn-worklet.js through a MessagePort;
// turn-core.js decides when a turn starts and ends, with Silero VAD and Smart Turn v3.2
// run here by transformers.js on the app's own ONNX Runtime (vendor/ort). Both models
// are shipped in vendor/models and read from the app's folder only: nothing is fetched
// from elsewhere, and the sound never leaves the device. If either cannot load, the
// detector falls back (no Smart Turn: a fixed wait after Silero; no Silero: the level).
import { env, AutoModel, Tensor } from "../vendor/transformers.min.js";
import { TurnCore } from "./turn-core.js";

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL("../vendor/models/", import.meta.url).pathname;   // a path, not a URL (embed-worker.js)
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = new URL("../vendor/ort/", import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

let core = null;

async function load() {
  let vad = null, turn = null, why = [];
  try {
    const m = await AutoModel.from_pretrained("onnx-community/silero-vad", { config: { model_type: "custom" }, dtype: "fp32" });
    const sr = new Tensor("int64", BigInt64Array.from([16000n]), []);
    let state = new Tensor("float32", new Float32Array(256), [2, 1, 128]);
    vad = async x => { const o = await m({ input: new Tensor("float32", x, [1, x.length]), sr, state }); state = o.stateN; return o.output.data[0]; };
  } catch (e) { why.push(`voice detector: ${e?.message || e}`); }
  if (vad) try {
    const m = await AutoModel.from_pretrained("pipecat-ai/smart-turn-v3.2", { config: { model_type: "custom" }, dtype: "fp32" });
    turn = async w => (await m({ audio: new Tensor("float32", w, [1, w.length]) })).probability.data[0];
    await turn(new Float32Array(128000));   // the first run compiles: done before the first turn, not during it
  } catch (e) { why.push(`turn model: ${e?.message || e}`); turn = null; }
  return { vad, turn, why };
}

self.onmessage = async e => {
  const d = e.data || {};
  if (d.type === "init") {
    const { vad, turn, why } = await load();
    const post = ev => {
      if (ev.type === "end") self.postMessage(ev, [ev.audio.buffer]);
      else self.postMessage(ev);
    };
    core = new TurnCore({ vad, turn, onEvent: post, ...(d.options || {}) });
    d.port.onmessage = m => core?.push(m.data);
    self.postMessage({ type: "ready", mode: turn ? "models" : vad ? "voice" : "level", why: why.join("; ") });
  } else if (d.type === "reset") core?.reset();
  else if (d.type === "hold") core?.setHold(d.on);
};
