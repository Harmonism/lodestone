// backchannel.js — the small sounds of listening in a conversation by voice (December 8, 2026).
//
// A person listening says "mm-hm" while the other talks, "yeah" or "right" when
// they finish, and "let me think" before an answer that needs a moment. Talk mode
// (main.js) asks for three kinds:
//   listen   a soft "mm-hm" in a pause of a long turn, now and then;
//   heard    a short acknowledgement the moment the end of a turn is heard, before
//            the words are even written out, so the wait is never dead air;
//   long     the same after a long turn ("I hear you");
//   think    a bridge before an answer that needs depth, when its first words are slow.
// They are said in the voice that reads the answers. With a natural voice
// (voicecloud.js) each phrase is read once, when the conversation by voice begins,
// and kept in this window's memory, so it plays at once; a phrase not ready yet is
// skipped, never said in another voice. With the device's voices, speech synthesis
// says it, queued before the answer's first sentence. Talk mode never calls them
// in a care moment or after a crisis reply: those end the conversation by voice.
// Nothing here is written into the conversation or sent to a model.

const P = {
  en: { listen: ["Mm-hm.", "Mm.", "Yeah."], heard: ["Mm-hm.", "Mm.", "Yeah.", "Right.", "Okay."], long: ["I hear you.", "Yeah, I see.", "Mm, I hear you."], think: ["Hmm, let me think.", "Let me think about that.", "Mm, give me a moment.", "Hmm."] },
  fr: { listen: ["Mm-hm.", "Mm.", "Oui."], heard: ["Mm-hm.", "Mm.", "Oui.", "D'accord.", "Je vois."], long: ["Je vous entends.", "Oui, je vois.", "Mm, je vous entends."], think: ["Hmm, laissez-moi réfléchir.", "Laissez-moi y réfléchir.", "Un instant.", "Hmm."] },
  es: { listen: ["Mm-hm.", "Mm.", "Sí."], heard: ["Mm-hm.", "Sí.", "Claro.", "Vale.", "Ya veo."], long: ["Entiendo.", "Sí, entiendo."], think: ["Hmm, déjame pensar.", "Un momento.", "Hmm."] },
  it: { listen: ["Mm-hm.", "Mm.", "Sì."], heard: ["Mm-hm.", "Sì.", "Certo.", "Capisco."], long: ["Capisco.", "Sì, capisco."], think: ["Mm, fammi pensare.", "Un attimo.", "Hmm."] },
  pt: { listen: ["Mm-hm.", "Mm.", "Sim."], heard: ["Mm-hm.", "Sim.", "Certo.", "Entendo."], long: ["Entendo.", "Sim, entendo."], think: ["Hmm, deixa-me pensar.", "Um momento.", "Hmm."] },
  de: { listen: ["Mhm.", "Mm.", "Ja."], heard: ["Mhm.", "Ja.", "Verstehe.", "Okay."], long: ["Verstehe.", "Ja, verstehe."], think: ["Hmm, lass mich nachdenken.", "Einen Moment.", "Hmm."] },
  ar: { listen: ["مم.", "نعم."], heard: ["نعم.", "مم.", "فهمت."], long: ["أسمعك.", "نعم، فهمت."], think: ["دعني أفكر قليلاً.", "لحظة.", "مم."] },
};
// Any other language: sounds, not words, so nothing is said in a language the person is not speaking.
const NEUTRAL = { listen: ["Mm-hm.", "Mm."], heard: ["Mm-hm.", "Mm."], long: ["Mm-hm."], think: ["Hmm."] };

export const phrasesFor = lang => P[String(lang || "").slice(0, 2).toLowerCase()] || NEUTRAL;
export const KINDS = ["listen", "heard", "long", "think"];

export class Backchannel {
  constructor() { this.cache = new Map(); this.audio = null; this.playing = false; this.last = ""; this.waiters = []; this.lang = "en"; this.sig = ""; this.synth = null; this.device = null; this.gen = 0; }

  /** Unlocks the sound during the practitioner's tap (a phone plays nothing a page starts on its own). */
  prime() {
    try {
      if (!this.audio) this.audio = new Audio();
      this.audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
      const p = this.audio.play(); if (p?.catch) p.catch(() => {});
    } catch {}
  }

  /**
   * Readies the phrases of `lang` in the voice that will read the answers.
   * `synth(text)` → Promise<Blob> for a natural voice, keyed by `sig` (route, voice, language);
   * else `device` = { voice, rate } for speech synthesis, or null for none.
   */
  prepare({ lang = "en", sig = "", synth = null, device = null } = {}) {
    this.lang = String(lang || "en").slice(0, 2).toLowerCase(); this.sig = sig; this.synth = synth; this.device = device;
    if (!synth) return;
    const all = [...new Set(Object.values(phrasesFor(this.lang)).flat())];
    let i = 0;
    const worker = async () => {
      while (i < all.length) {
        const text = all[i++], k = `${sig}|${text}`;
        if (this.cache.has(k)) continue;
        const entry = { url: null };
        this.cache.set(k, entry);
        try { const b = await synth(text); if (b?.size) entry.url = URL.createObjectURL(b); else this.cache.delete(k); }
        catch { this.cache.delete(k); }   // tried again the next time the conversation by voice begins
      }
    };
    worker(); worker();   // two at a time: the first ones are ready within a second or two
  }

  /** Whether one of the phrases of `kind` can be said now. */
  can(kind) { return !!this.choices(kind).length; }

  choices(kind) {
    const list = phrasesFor(this.lang)[kind] || [];
    if (this.synth) return list.filter(t => this.cache.get(`${this.sig}|${t}`)?.url);
    return this.device?.voice && typeof speechSynthesis !== "undefined" ? list : [];
  }

  /** Says one phrase of `kind`, never the one said last; true if something is said. */
  say(kind, { volume = 0.85 } = {}) {
    if (this.playing) return false;
    let list = this.choices(kind);
    if (list.length > 1) list = list.filter(t => t !== this.last);
    if (!list.length) return false;
    const text = list[Math.floor(Math.random() * list.length)];
    this.last = text;
    const gen = ++this.gen;
    const done = () => { if (gen !== this.gen) return; this.playing = false; const w = this.waiters; this.waiters = []; w.forEach(r => r()); };
    this.playing = true;
    if (this.synth) {
      const url = this.cache.get(`${this.sig}|${text}`).url;
      try {
        if (!this.audio) this.audio = new Audio();
        this.audio.onended = done; this.audio.onerror = done;
        this.audio.src = url; this.audio.volume = Math.max(0, Math.min(1, volume));
        const p = this.audio.play(); if (p?.catch) p.catch(done);
      } catch { done(); return false; }
    } else {
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.voice = this.device.voice; u.lang = this.device.voice.lang; u.rate = this.device.rate || 1; u.volume = Math.max(0, Math.min(1, volume));
        u.onend = done; u.onerror = done;
        this.held = u;   // Chromium drops the end event of an utterance nothing references
        speechSynthesis.speak(u);
      } catch { done(); return false; }
    }
    setTimeout(done, 4000);   // a lost end event never leaves talk mode waiting
    return true;
  }

  busy() { return this.playing; }
  /** Resolves once nothing is being said. */
  idle() { return this.playing ? new Promise(r => this.waiters.push(r)) : Promise.resolve(); }
  stop() {
    if (!this.playing) return;
    this.gen++; this.playing = false;
    try { this.audio?.pause(); } catch {}
    if (!this.synth) { try { speechSynthesis.cancel(); } catch {} }
    const w = this.waiters; this.waiters = []; w.forEach(r => r());
  }
}
