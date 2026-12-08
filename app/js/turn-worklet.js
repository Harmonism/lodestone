// turn-worklet.js — the microphone's sound, brought to 16 kHz mono for the turn detector (December 8, 2026).
// Runs in the audio thread. Each render quantum (128 frames at the context's rate) is
// low-passed by a running average over the decimation span and resampled linearly to
// 16 kHz; 512 samples (32 ms) at a time go to turn-worker.js through the port it was handed.
class TurnTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000; this.pos = 0; this.prev = 0;
    this.out = new Float32Array(512); this.n = 0; this.port2 = null;
    this.span = Math.max(1, Math.round(this.ratio)); this.hist = new Float32Array(this.span); this.h = 0; this.sum = 0;
    this.port.onmessage = e => { if (e.data?.port) this.port2 = e.data.port; };
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch || !this.port2) return true;
    for (let i = 0; i < ch.length; i++) {
      // a box filter as wide as the step: enough against aliasing for speech models
      this.sum += ch[i] - this.hist[this.h]; this.hist[this.h] = ch[i]; this.h = (this.h + 1) % this.span;
      const x = this.sum / this.span;
      while (this.pos <= 1) {
        this.out[this.n++] = this.prev + (x - this.prev) * this.pos;
        if (this.n === 512) { this.port2.postMessage(this.out, [this.out.buffer]); this.out = new Float32Array(512); this.n = 0; }
        this.pos += this.ratio;
      }
      this.pos -= 1; this.prev = x;
    }
    return true;
  }
}
registerProcessor("turn-tap", TurnTap);
