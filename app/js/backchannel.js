// backchannel.js — the small sounds of listening in a conversation by voice (December 8, 2026).
//
// A person listening says "mm-hm" while the other talks, "yeah" or "right" when
// they finish, and "let me think" before an answer that needs a moment. Talk mode
// (main.js) asks for three kinds:
//   listen   a soft "mm-hm" in a pause of a long turn, now and then;
//   heard    a short acknowledgement the moment the end of a turn is heard, before
//            the words are even written out, so the wait is never dead air;
//   long     the same after a long turn ("I hear you");
//   think    a bridge before an answer that needs depth, when its first words are slow;
//   here     the answer to "are you there?", said at once with no turn to the model (December 8, 2026).
// They are said in the voice that reads the answers. With a natural voice
// (voicecloud.js) each phrase is read once, when the conversation by voice begins,
// and kept in this window's memory, so it plays at once; a phrase not ready yet is
// skipped, never said in another voice. With the device's voices, speech synthesis
// says it, queued before the answer's first sentence. Talk mode never calls them
// in a care moment or after a crisis reply: those end the conversation by voice.
// Nothing here is written into the conversation or sent to a model.

const P = {
  en: { listen: ["Mm-hm.", "Mm.", "Yeah."], heard: ["Mm-hm.", "Mm.", "Yeah.", "Right.", "Okay."], long: ["I hear you.", "Yeah, I see.", "Mm, I hear you."], think: ["Hmm, let me think.", "Let me think about that.", "Mm, give me a moment.", "Hmm."], here: ["Yes, I'm here.", "I'm here.", "Yes, I'm with you."] },
  fr: { listen: ["Mm-hm.", "Mm.", "Oui."], heard: ["Mm-hm.", "Mm.", "Oui.", "D'accord.", "Je vois."], long: ["Je vous entends.", "Oui, je vois.", "Mm, je vous entends."], think: ["Hmm, laissez-moi réfléchir.", "Laissez-moi y réfléchir.", "Un instant.", "Hmm."], here: ["Oui, je suis là.", "Je suis là."] },
  es: { listen: ["Mm-hm.", "Mm.", "Sí."], heard: ["Mm-hm.", "Sí.", "Claro.", "Vale.", "Ya veo."], long: ["Entiendo.", "Sí, entiendo."], think: ["Hmm, déjame pensar.", "Un momento.", "Hmm."], here: ["Sí, aquí estoy.", "Aquí estoy."] },
  it: { listen: ["Mm-hm.", "Mm.", "Sì."], heard: ["Mm-hm.", "Sì.", "Certo.", "Capisco."], long: ["Capisco.", "Sì, capisco."], think: ["Mm, fammi pensare.", "Un attimo.", "Hmm."], here: ["Sì, sono qui.", "Sono qui."] },
  pt: { listen: ["Mm-hm.", "Mm.", "Sim."], heard: ["Mm-hm.", "Sim.", "Certo.", "Entendo."], long: ["Entendo.", "Sim, entendo."], think: ["Hmm, deixa-me pensar.", "Um momento.", "Hmm."], here: ["Sim, estou aqui.", "Estou aqui."] },
  de: { listen: ["Mhm.", "Mm.", "Ja."], heard: ["Mhm.", "Ja.", "Verstehe.", "Okay."], long: ["Verstehe.", "Ja, verstehe."], think: ["Hmm, lass mich nachdenken.", "Einen Moment.", "Hmm."], here: ["Ja, ich bin da.", "Ich bin da."] },
  ar: { listen: ["مم.", "نعم."], heard: ["نعم.", "مم.", "فهمت."], long: ["أسمعك.", "نعم، فهمت."], think: ["دعني أفكر قليلاً.", "لحظة.", "مم."], here: ["نعم، أنا هنا.", "أنا هنا."] },
};
// Any other language: sounds, not words, so nothing is said in a language the person is not speaking.
const NEUTRAL = { listen: ["Mm-hm.", "Mm."], heard: ["Mm-hm.", "Mm."], long: ["Mm-hm."], think: ["Hmm."], here: [] };   // no "here" without words: the model answers

export const phrasesFor = lang => P[String(lang || "").slice(0, 2).toLowerCase()] || NEUTRAL;
export const KINDS = ["listen", "heard", "long", "think", "here"];

// ─── The reaction (December 8, 2026) ─────────────────────────────────────────
// What a present listener says the moment the other stops, from what was said: "Yes, I'm here."
// to "are you there?", "Yeah… I do." to "you know what I mean?", "I hear you…" to "I feel so sad".
// A fast model writes it from the words and the last thing Lodestone said, with no backbone and no
// deliberation (phone.js and engine.js reflex()); its punctuation carries the tone. It is said at
// once while the full answer is prepared, and the answer is told it was said (main.js spokenBlock).
export const REACTION_PROMPT = `You give only the instinctive spoken reaction a warm, present listener makes the moment the other person stops talking, before any real answer. You are Lodestone, a guide, in a conversation by voice.

Write 1 to 6 words in the language they spoke, punctuated for how it should sound: an ellipsis for softness or a thought trailing, a full stop for calm, an exclamation mark only for real brightness. Match what was said:
- they check that you are there or can hear them: a plain yes ("Yes, I'm here.")
- they ask whether you follow, understand or agree: a knowing yes ("Yeah… I do.", "I do, yes.")
- they share something painful, heavy or tender: a quiet acknowledgement ("I hear you…", "Oh… that's hard.")
- they share something good: warmth ("Oh, that's lovely!")
- they think aloud, tell or explain: a listener's sound ("Mm, yeah.", "Right…", "Mm-hm.")
- they ask a real question: a brief natural opening ("Hm, let me see…", "Mm, well…"), never the answer itself
- they greet you: a greeting back
Never answer the substance, advise, flatter, repeat their words, use quotation marks or emoji, or address them by name.

On a second line write ENOUGH only if your reaction fully completes the exchange and nothing should follow (they only checked that you are there, only thanked you, or only said goodbye); otherwise write MORE.`;
/** The messages for the reaction to `said`, with what Lodestone last said for context. */
export function reactionMessages(said, before = "") {
  const ctx = String(before || "").replace(/\s+/g, " ").trim().slice(-400);
  return [{ role: "system", content: REACTION_PROMPT },
    { role: "user", content: `${ctx ? `Lodestone last said: ${ctx}\n\n` : ""}They just said: ${String(said || "").trim().slice(0, 1200)}` }];
}
/** { say, enough } from the model's two lines, or null when it gave nothing usable. */
export function readReaction(out) {
  const lines = String(out || "").replace(/<think>[\s\S]*?<\/think>/g, "").split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  let say = lines[0].replace(/^["“”'«»*\s-]+|["“”'«»*\s]+$/g, "").replace(/^(reaction|réaction)\s*:\s*/i, "").trim();
  const enough = /\bENOUGH\b/.test(lines.slice(1).join(" ")) || /\bENOUGH\b\s*$/.test(lines[0]);
  say = say.replace(/\s*\b(ENOUGH|MORE)\b\s*$/, "").trim();
  if (!/[\p{L}]/u.test(say) || say.split(/\s+/).length > 8 || say.length > 70) return null;
  return { say, enough };
}

// "Are you there?" and its kin, in the languages that have a "here" phrase: a presence check, not a question for the model.
const PRESENCE = [
  /^(are you|r u|you) (still )?(there|here|with me|listening)$/, /^(can|do) you (still )?hear me$/, /^(hello|hey|hi)( there)?$/, /^still there$/,
  /^(tu es|t'es|tu es toujours|vous êtes|vous êtes toujours|es-tu|êtes-vous) (toujours )?là$/, /^(tu m'entends|vous m'entendez|tu m'écoutes|vous m'écoutez)$/, /^allô$|^allo$/,
  /^(estás|estas|está usted) (ahí|ahi|ahí todavía)$/, /^(me oyes|me escuchas)$/, /^(ci sei|mi senti)$/, /^(bist du|sind sie) (noch )?da$/, /^(hörst du mich|hören sie mich)$/,
  /^(você está|voce esta|está|esta) (aí|ai)$/, /^(me ouve|me ouves)$/, /^(هل )?(أنت|انت) (هنا|معي)$/, /^(هل )?تسمعني$/,
];
/** Whether `text` only asks whether Lodestone is there (a greeting alone counts only when asked as a question). */
export function isPresenceCheck(text) {
  const raw = String(text || "").trim();
  const t = raw.toLowerCase().replace(/\blodestone\b/g, "").replace(/[.,!?…¿¡؟"“”«»]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 6) return false;
  if (/^(hello|hey|hi)( there)?$/.test(t) && !/[?؟]\s*$/.test(raw)) return false;
  return PRESENCE.some(re => re.test(t));
}
/** Whether `text` asks something: a reply to it begins with the answer, not with "mm-hm". */
export function isQuestion(text) {
  const t = String(text || "").trim().toLowerCase();
  return /[?؟]\s*$/.test(t) || /^(what|why|how|who|where|when|which|is|are|do|does|did|can|could|would|should|will|qu|pourquoi|comment|est-ce|où|quand|qui|quel|quelle|peux|pouvez|qué|por qué|cómo|dónde|cuándo|quién|perché|come|cosa|was|warum|wie|wo|wann|wer|o que|por que|como|onde|quando|هل|ما|لماذا|كيف|أين|متى|من)\b/.test(t);
}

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

  /**
   * Says a short line written for this moment (the reaction), in the answering voice: read on the spot
   * by the natural voice (kept, should the same line come again), or by the device's. Resolves true once
   * it starts, false if it cannot be said within `waitMs`.
   */
  async sayLine(text, { waitMs = 1500, volume = 0.95 } = {}) {
    text = String(text || "").trim();
    if (!text || this.playing) return false;
    const gen = ++this.gen;
    const done = () => { if (gen !== this.gen) return; this.playing = false; const w = this.waiters; this.waiters = []; w.forEach(r => r()); };
    if (this.synth) {
      const k = `${this.sig}|${text}`;
      let entry = this.cache.get(k);
      if (!entry?.url) {
        entry = { url: null }; this.cache.set(k, entry);
        // Busy while it is voiced, so the answer behind it waits for it rather than playing under it.
        this.playing = true;
        const got = this.synth(text).then(b => { if (b?.size) entry.url = URL.createObjectURL(b); return !!entry.url; }).catch(() => false);
        const ok = await Promise.race([got, new Promise(r => setTimeout(() => r(false), waitMs))]);
        if (!ok || gen !== this.gen) { if (!entry.url) this.cache.delete(k); done(); return false; }
      }
      this.playing = true; this.last = text;
      try {
        if (!this.audio) this.audio = new Audio();
        this.audio.onended = done; this.audio.onerror = done;
        this.audio.src = entry.url; this.audio.volume = volume;
        const p = this.audio.play(); if (p?.catch) p.catch(done);
      } catch { done(); return false; }
    } else {
      if (!this.device?.voice || typeof speechSynthesis === "undefined") return false;
      this.playing = true; this.last = text;
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.voice = this.device.voice; u.lang = this.device.voice.lang; u.rate = this.device.rate || 1; u.volume = volume;
        u.onend = done; u.onerror = done; this.held = u;
        speechSynthesis.speak(u);
      } catch { done(); return false; }
    }
    setTimeout(done, 6000);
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

// An opening that only acknowledges ("Yes.", "Oh, that is hard.", "Je t'entends."), dropped from what is spoken when
// a reaction was already said: the text on screen keeps it.
const ACK_OPEN = /^\s*(?:yes|yeah|yep|yup|right|exactly|of course|sure|oh|ah|aw|mm+|hmm+|i hear you|i see|i know|okay|ok|absolutely|indeed|totally|got it|that'?s (?:hard|tough|wonderful|great)|oui|ouais|d'accord|exactement|bien s[uû]r|je t'entends|je vois|je comprends|tout à fait|s[ií]|claro|vale|exacto|te escucho|ya|entiendo|نعم|أجل|طبعا|فاهم)(?=[\s,.!?…]|$)/i;

/** Where the spoken answer starts after a reaction: past an opening that only acknowledges, or 0; null while undecided. */
export function openingCut(out, final = false) {
  out = String(out || "");
  const m = out.match(/^\s*[^.!?…]{0,80}?[.!?…]+(?:\s+|$)/);
  if (!m) return !final && out.length < 90 ? null : 0;
  if (!final && m[0].length === out.length && !/\s$/.test(m[0])) return null;   // the sentence may go on ("Yes… and")
  return m[0].trim().split(/\s+/).length <= 6 && ACK_OPEN.test(m[0]) ? m[0].length : 0;
}
