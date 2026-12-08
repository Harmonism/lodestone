// turn-core.js — when a person has finished speaking (December 8, 2026).
//
// The pipeline the field converged on for voice agents built on a text model
// (Pipecat's default, the open counterpart of OpenAI's semantic VAD and of the
// semantic VAD in Kyutai's Unmute): a voice detector that hears speech frame by
// frame, and, at the first short silence, a turn model that hears whether what
// was said is finished, by its intonation and rhythm, not by a fixed wait.
//   Silero VAD v5 (MIT), 32 ms frames: speech starts at 0.5 held for 96 ms and
//     lapses below 0.35, Silero's own thresholds (asr-worker.js uses the same).
//   Smart Turn v3.2 (Pipecat, BSD-2-Clause; Whisper-tiny encoder, 8 M parameters,
//     23 languages), on the last 8 s of the turn. Asked at 200 ms of silence
//     (Pipecat's stop_secs with Smart Turn), at 600 and at 1,200 ms; the surer it
//     is, the sooner the reply, as OpenAI's semantic VAD sets its wait from the
//     model's probability: finished at 0.85 at the first asking, 0.6 at the second,
//     0.5 (the model's own threshold) at the third. A turn it still finds unfinished
//     ends anyway at 2,400 ms of silence: a pause to think is waited for, a silence is not.
// Without the models (a browser that cannot run them), a level detector with an
// adaptive noise floor ends a turn after 0.7 s of silence, 1.05 s after a long turn.
//
// Pure logic: frames in, events out. turn-worker.js runs it with the models;
// tools/test-turn.mjs runs it with ONNX Runtime on recorded turns.
//
// Events (onEvent):
//   { type: "start" }                         speech began a turn
//   { type: "vad", p, run, level }            every frame: speech probability, ms of the current run of speech
//   { type: "pause", p, silence, voiced }     a pause the turn model finds unfinished (p null without it)
//   { type: "end", audio, voiced, p, reason } the turn, 16 kHz mono from 300 ms before its first word
//   { type: "discard" }                       a turn begun on too little speech (a cough, a click)

export const RATE = 16000, WIN = 512, CTX = 64;
const FRAME_MS = WIN / RATE * 1000;   // 32 ms
export const DEFAULTS = {
  on: 0.5, off: 0.35, startMs: 96, prerollMs: 300, minTurnMs: 250,
  checksMs: [200, 600, 1200], finishedAt: [0.85, 0.6, 0.5], maxWaitMs: 2400,
  // without the models
  levelEndMs: 700, levelEndLongMs: 1050, levelLongTurnMs: 5000, levelPauseMs: 420,
  maxTurnS: 120,
};

export class TurnCore {
  /**
   * vad(frame: Float32Array(576)) → Promise<number> (null: no voice model, use the level)
   * turn(audio: Float32Array(128000)) → Promise<number> (null: no turn model)
   */
  constructor({ vad = null, turn = null, onEvent = () => {}, ...opts } = {}) {
    Object.assign(this, { vad, turn, onEvent, o: { ...DEFAULTS, ...opts } });
    this.ctx = new Float32Array(CTX + WIN);
    this.pend = new Float32Array(WIN); this.pendN = 0;
    this.pre = [];   // the frames before a turn, for its first syllable
    this.noise = 0.01;
    this.hold = false;
    this.chain = Promise.resolve();
    this.reset();
  }

  /** Forget the turn under way (after its end was handled, or to listen afresh). */
  reset() {
    this.inTurn = false; this.chunks = []; this.voicedMs = 0; this.runMs = 0; this.onRun = 0;
    this.silenceMs = 0; this.checked = 0; this.lastP = null;
  }

  /** Lodestone's own sound is playing: its frames are neither speech nor silence, and stay out of the turn. */
  setHold(on) { this.hold = !!on; }

  /** 16 kHz samples, any length. Returns the promise of their processing. */
  push(samples) {
    const s = samples instanceof Float32Array ? samples : Float32Array.from(samples);
    this.chain = this.chain.then(() => this.consume(s)).catch(e => this.onEvent({ type: "error", message: String(e?.message || e) }));
    return this.chain;
  }

  async consume(s) {
    let i = 0;
    while (i < s.length) {
      const n = Math.min(WIN - this.pendN, s.length - i);
      this.pend.set(s.subarray(i, i + n), this.pendN); this.pendN += n; i += n;
      if (this.pendN === WIN) { const f = this.pend.slice(); this.pendN = 0; await this.frame(f); }
    }
  }

  async frame(f) {
    const o = this.o;
    let level = 0; for (const v of f) level += v * v; level = Math.sqrt(level / f.length);
    this.ctx.copyWithin(0, WIN); this.ctx.set(f, CTX);
    if (this.hold) {   // our own voice: not counted, not kept
      if (this.inTurn) this.chunks.push(new Float32Array(WIN));
      this.onEvent({ type: "vad", p: 0, run: 0, level });
      return;
    }
    let p;
    if (this.vad) p = await this.vad(this.ctx.slice());
    else {
      const th = Math.max(0.012, this.noise * 3);
      if (level <= th && !this.inTurn) this.noise = this.noise * 0.95 + level * 0.05;
      p = level > th ? 1 : 0;
    }
    const speech = this.onRun > 0 ? p >= o.off : p >= o.on;
    this.onRun = speech ? this.onRun + FRAME_MS : 0;
    this.onEvent({ type: "vad", p, run: this.onRun, level });

    if (!this.inTurn) {
      this.pre.push(f); const keep = Math.ceil(o.prerollMs / FRAME_MS) + Math.ceil(o.startMs / FRAME_MS);
      while (this.pre.length > keep) this.pre.shift();
      if (this.onRun >= o.startMs) {
        this.inTurn = true; this.chunks = this.pre.slice(); this.pre = [];
        this.voicedMs = this.onRun; this.silenceMs = 0; this.checked = 0;
        this.onEvent({ type: "start" });
      }
      return;
    }
    this.chunks.push(f);
    if (this.chunks.length * FRAME_MS > o.maxTurnS * 1000) return this.end("long");
    if (speech) { this.voicedMs += FRAME_MS; this.silenceMs = 0; this.checked = 0; return; }
    this.silenceMs += FRAME_MS;

    if (!this.vad) {   // the level detector: a fixed wait, longer after a long turn
      const endMs = this.voicedMs >= o.levelLongTurnMs ? o.levelEndLongMs : o.levelEndMs;
      if (this.silenceMs >= o.levelPauseMs && this.silenceMs - FRAME_MS < o.levelPauseMs) this.onEvent({ type: "pause", p: null, silence: this.silenceMs, voiced: this.voicedMs });
      if (this.silenceMs >= endMs) return this.endOrDiscard("silence");
      return;
    }
    if (this.voicedMs < o.minTurnMs && this.silenceMs >= o.checksMs[0] * 2) return this.endOrDiscard("short");
    const due = o.checksMs[this.checked];
    if (due != null && this.silenceMs >= due) {
      this.checked++;
      if (this.voicedMs < o.minTurnMs) return;
      if (!this.turn) { if (this.checked === o.checksMs.length) return this.end("silence"); return; }
      const pr = await this.turn(this.window());
      this.lastP = pr;
      if (pr >= o.finishedAt[this.checked - 1]) return this.end("finished");
      this.onEvent({ type: "pause", p: pr, silence: this.silenceMs, voiced: this.voicedMs });
      return;
    }
    if (this.silenceMs >= o.maxWaitMs) return this.end("timeout");
  }

  /** The last 8 s of the turn, zeros in front. */
  window() {
    const out = new Float32Array(128000);
    let at = out.length;
    for (let k = this.chunks.length - 1; k >= 0 && at > 0; k--) {
      const c = this.chunks[k], n = Math.min(c.length, at);
      out.set(c.subarray(c.length - n), at - n); at -= n;
    }
    return out;
  }

  endOrDiscard(reason) {
    if (this.voicedMs < this.o.minTurnMs) { this.reset(); this.onEvent({ type: "discard" }); return; }
    this.end(reason);
  }

  end(reason) {
    // The trailing silence beyond 300 ms is not sent to be written out.
    const trim = Math.max(0, Math.floor((this.silenceMs - 300) / FRAME_MS));
    const kept = this.chunks.slice(0, this.chunks.length - trim);
    const audio = new Float32Array(kept.length * WIN);
    kept.forEach((c, k) => audio.set(c, k * WIN));
    const ev = { type: "end", audio, voiced: this.voicedMs, p: this.lastP, reason };
    this.reset();
    this.onEvent(ev);
  }
}

/** 16-bit PCM WAV of 16 kHz mono samples: what Whisper, on the device or at a provider, is given. */
export function wavOf(samples, rate = RATE) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}

// What a listener says while another speaks, in the languages Lodestone answers in:
// heard over Lodestone's answer, these are not an interruption (Pipecat's and
// AssemblyAI's backchannel filters; LiveKit's adaptive interruption handling).
const BACKCHANNEL = new Set(("mm mmm mhm mm-hm mm-hmm hmm hm uh-huh uh huh yeah yes yep yup ok okay right sure i see go on true exactly " +
  "oui ouais d'accord ok je vois voilà exactement " +
  "sí si vale claro ya entiendo exacto " +
  "sì certo capisco esatto " +
  "sim certo entendo exato " +
  "ja genau verstehe stimmt " +
  "نعم اه ايه طيب صحيح " +
  "да ага угу понятно").split(/\s+/));
/** Whether words heard over Lodestone's answer are only a listener's "mm-hm" or "yeah". */
export function isBackchannel(text) {
  const words = String(text || "").toLowerCase().replace(/[.,!?…،؟;:"“”«»()]/g, " ").split(/\s+/).filter(Boolean);
  return !words.length || (words.length <= 4 && words.every(w => BACKCHANNEL.has(w)));
}
/** Whether words heard over Lodestone's answer are its own voice come back through the microphone. */
export function isEcho(text, spoken) {
  const norm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[\p{L}\p{N}']+/gu) || [];
  const heard = norm(text), said = new Set(norm(spoken));
  if (heard.length < 3 || !said.size) return false;
  return heard.filter(w => said.has(w)).length / heard.length >= 0.7;
}
