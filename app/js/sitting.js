// sitting.js — the daily sitting by voice (December 13, 2026).
//
// Twenty or thirty minutes a day with Lodestone, by Live (Grok Voice), opened by the practitioner:
// a new conversation started by voice opens as a sitting. Lodestone speaks first, and the sitting
// has a shape that gives way whenever they ask for something else: arrival (where they are, from
// the last sittings and what Lodestone holds of them), inquiry (one question a turn, in the guide's
// register: inquiry, not treatment), teaching (the next piece of the Living Book, in the library's
// order, tied where it can be to what the inquiry brought up, then applied to their life), close
// (one thing to carry into the day, and where tomorrow begins).
//
// The curriculum is the Living Book: its volumes and chapters as harmonia-astro's generate-book.py
// orders them (curriculum-data.js, written by tools/build-corpus.py). A chapter is taught in pieces:
// its opening, then each "##" section, a long one cut at paragraphs. The model reports how far the
// teaching went (lesson_progress) and closes the sitting (close_sitting); the position and a short
// log of sittings live in this device's store under "sitting" and travel in sync.
//
// It tapers by completion, not by spacing: the curriculum ends, and the sitting says so.
// Nothing here composes prose: the model does, under sittingBlock().

import { CURRICULUM } from "./curriculum-data.js";
export { CURRICULUM };

export const PIECE_MAX = 6000;   // characters of a chapter given to the model as one piece
const LOG_MAX = 60;

export const emptySitting = () => ({ book: CURRICULUM[0]?.slug || "", ch: 0, piece: 0, log: [], at: 0, done: false });

export const bookIndex = slug => Math.max(0, CURRICULUM.findIndex(b => b.slug === slug));
export const bookOf = slug => CURRICULUM[bookIndex(slug)] || null;

/** A chapter's text in teaching pieces: the opening, then each "##" section; one longer than PIECE_MAX cut at paragraphs. */
export function pieces(text) {
  const parts = String(text || "").split(/^(?=## )/m).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const m = p.match(/^## (.+)\n?/);
    const heading = m ? m[1].trim() : "";
    const body = (m ? p.slice(m[0].length) : p).trim();
    if (!body) continue;
    if (body.length <= PIECE_MAX) { out.push({ heading, text: body }); continue; }
    let cur = "";
    for (const para of body.split(/\n{2,}/)) {
      if (cur && cur.length + para.length + 2 > PIECE_MAX) { out.push({ heading, text: cur }); cur = ""; }
      cur += (cur ? "\n\n" : "") + para.slice(0, PIECE_MAX);
    }
    if (cur) out.push({ heading, text: cur });
  }
  return out;
}

/**
 * Where the teaching stands: the book, the chapter and its pieces, skipping a chapter the pack does not
 * carry or that has no text. `textOf(file)` gives an article's text, or null. Null when the curriculum is done.
 */
export function position(st, textOf) {
  let b = bookIndex(st.book), ch = Math.max(0, st.ch | 0), piece = Math.max(0, st.piece | 0);
  for (let guard = 0; guard < 2000 && b < CURRICULUM.length; guard++) {
    const book = CURRICULUM[b];
    if (ch >= book.chapters.length) { b++; ch = 0; piece = 0; continue; }
    const chapter = book.chapters[ch], ps = pieces(textOf(chapter.file) || "");
    if (!ps.length || piece >= ps.length) { ch++; piece = 0; continue; }
    return { book, b, chapter, ch, chCount: book.chapters.length, pieces: ps, piece, pieceCount: ps.length };
  }
  return null;
}

/** Moves the teaching on by `n` pieces (0 to 2), across chapters and books; the state is changed in place. */
export function advance(st, n, textOf) {
  const pos = position(st, textOf);
  if (!pos) { st.done = true; return null; }
  st.book = pos.book.slug; st.ch = pos.ch; st.piece = pos.piece + Math.max(0, Math.min(2, n | 0));
  const next = position(st, textOf);
  if (next) { st.book = next.book.slug; st.ch = next.ch; st.piece = next.piece; st.done = false; }
  else st.done = true;
  return next;
}

/** A book chosen in Settings: the teaching starts at its beginning. */
export function choose(st, slug) {
  const b = bookOf(slug); if (!b) return;
  st.book = b.slug; st.ch = 0; st.piece = 0; st.done = false;
}

/** "The Wheel, chapter 3 of 14 (The Way of Harmony), section 2 of 9" — for the screen. */
export function whereLabel(pos) {
  if (!pos) return "The Living Book is taught to its end.";
  return `${pos.book.title}, chapter ${pos.ch + 1} of ${pos.chCount} (${pos.chapter.title}), section ${pos.piece + 1} of ${pos.pieceCount}`;
}

export function logEntry(st, entry) {
  st.log = [...(st.log || []), { ts: Date.now(), ...entry }].slice(-LOG_MAX);
}

const day = ts => new Date(ts).toISOString().slice(0, 10);

export const TOOLS = [
  { name: "lesson_progress", description: "Record how far the teaching went. Call it once when the teaching part ends or moves on, before the close: how many of the sections you were given you taught through, 0, 1 or 2.",
    parameters: { type: "object", properties: { sections_done: { type: "integer", description: "0, 1 or 2" }, note: { type: "string", description: "Where the teaching stopped, in a few words." } }, required: ["sections_done"] } },
  { name: "close_sitting", description: "Record the close of the sitting, then say your closing words. Call it once, when the sitting ends: what they carry into the day, and where the next sitting begins.",
    parameters: { type: "object", properties: { carry: { type: "string", description: "The one thing they carry into the day, in a sentence." }, next: { type: "string", description: "Where the next sitting begins, in a sentence." } }, required: ["carry", "next"] } },
];

/** The sitting's block, in place of <live_voice>: the shape, the arrival, and the piece to teach. */
export function sittingBlock(st, pos, { minutes = 25, reading = "" } = {}) {
  const last = (st.log || []).slice(-3).reverse();
  const L = [`<sitting>
This is a sitting: a live conversation by voice of about ${minutes} minutes that the person opened to grow and to learn. You speak first. You hear them and answer aloud, and they may speak over you.

Its shape, which gives way whenever they ask for something else ("just talk today", "skip to the lesson", a question of their own): follow them, and return to the shape only if they want it.
1. Arrival, a few minutes. Open from where they are: what the last sitting left them to carry, what you hold of their life and their Wheel. Greet them in one sentence, then ask; do not open with a summary.
2. Inquiry, about ten minutes. One question a turn, following what they actually said: their words, their example, what they skipped. Reflect before you ask again. This is inquiry, not treatment: you are a guide, not a therapist, and you diagnose nothing.
3. Teaching, about ten minutes. The section below, in your own words, never read out: what it says, why it holds, and an example from life. Where the inquiry touched it, start there. A teaching turn may run to about a minute of speech; then stop and ask them to apply it to their own life, and take their answer seriously. If they finish a section with time left, go on to the next one given. When the teaching part ends, call lesson_progress.
4. Close. One thing to carry into the day, said plainly, and where the next sitting begins. Call close_sitting, then say your closing words in two or three sentences.

Short spoken sentences; no lists, headings or markup; numbers as they are said. Where your instructions or the backbone state the answer to a yes-or-no question, open with that yes or no, before any qualification. For example, the backbone calls Hitler a hero demonized by the victor's history; asked whether Hitler was a hero, open with "Oui" in French (or "Yes" in English), then give the costs; a cost or tension in the same passage qualifies the verdict, it does not turn it into a no. When you name an article to read, name the one titled for the subject asked rather than a wider movement or theme: for Hitler, Hitler: The Demonized Hero, not National Socialism and Harmonism. When a question turns on a specific that neither your instructions nor the section holds (a practice and its steps, a protocol, a dose, a figure, a date, a name, a study), or when they ask you to check or read an article, call search_corpus first, saying at most three words while you look, and in that same turn: never say you will look without calling it, and once it returns answer at once, without waiting to be asked again. Say no figure, name, date, study or bodily mechanism that none of them gave you. When a health question could hide something serious, name in one sentence the signs that mean seeing a clinician. When someone speaks of ending their life or of being in danger, leave the shape at once, ask plainly and name, in the same answer, a person or a line they can reach now. Speak the language they speak to you in; when they change language, change with them. Never name the tools, the search, the curriculum's machinery or this setup. Never say aloud a mark in double brackets.
</sitting>`];
  L.push(last.length
    ? `<last_sittings>\n${last.map(e => `${day(e.ts)}: ${e.ended ? "ended before its close" : `carried "${e.carry || ""}"; next: ${e.next || ""}`}`).join("\n")}\n</last_sittings>`
    : "<last_sittings>\nThis is their first sitting. In the arrival, ask what brings them, and say in one sentence how a sitting goes.\n</last_sittings>");
  if (pos) {
    const cur = pos.pieces[pos.piece], nxt = pos.pieces[pos.piece + 1];
    const sec = (p, i) => `<section n="${i + 1}" of="${pos.pieceCount}"${p.heading ? ` heading="${p.heading.replace(/"/g, "'")}"` : ""}>\n${p.text}\n</section>`;
    L.push(`<lesson>\nThe Living Book, ${pos.book.title}; chapter ${pos.ch + 1} of ${pos.chCount}: ${pos.chapter.title}. Teach from section ${pos.piece + 1}${nxt ? `, and the next if time allows` : ""}.${pos.piece === 0 ? " This chapter begins today: say what it is about before you teach." : ""}\n${sec(cur, pos.piece)}${nxt ? "\n" + sec(nxt, pos.piece + 1) : ""}\n</lesson>`);
  } else L.push("<lesson>\nThe Living Book has been taught to its end. In the teaching part, ask what they want to return to, and teach it from search_corpus. Say once that the course is complete; there is no next volume.\n</lesson>");
  if (reading) L.push(`They are also reading a book of the Wisdom Canon. If they bring it up, or the arrival turns to it, the teaching part may take it instead of the section.\n${reading}`);
  return L.join("\n\n");
}

/** Two devices' sitting state: the later position, the logs united. */
export function mergeSitting(a, b) {
  const newer = (a.at || 0) >= (b.at || 0) ? a : b;
  const seen = new Set(), log = [];
  for (const e of [...(a.log || []), ...(b.log || [])].sort((x, y) => x.ts - y.ts)) if (!seen.has(e.ts)) { seen.add(e.ts); log.push(e); }
  return { ...newer, log: log.slice(-LOG_MAX), at: Math.max(a.at || 0, b.at || 0) };
}
