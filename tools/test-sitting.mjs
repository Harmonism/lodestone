// test-sitting.mjs — the sitting's curriculum and state (app/js/sitting.js), with no browser.
// node tools/test-sitting.mjs "$PWD/app"
import { readFileSync } from "node:fs";
const app = process.argv[2];
const S = await import(app + "/js/sitting.js");
const corpus = JSON.parse(readFileSync(app + "/corpus/corpus.json", "utf8"));
const texts = new Map(corpus.articles.map(a => [a.p, a.x]));
const textOf = f => texts.get(f) || null;
let ok = 0, bad = 0; const t = (c, m, d = "") => { if (c) ok++; else { bad++; console.log("FAIL", m, d); } };

t(S.CURRICULUM.length >= 10 && S.CURRICULUM[0].slug === "philosophical-foundations", "the curriculum is the Living Book, in the library's order", S.CURRICULUM.map(b => b.slug).join(","));
const all = S.CURRICULUM.flatMap(b => b.chapters);
t(all.every(c => texts.has(c.file)), "every chapter is in the pack");

const ps = S.pieces(textOf("Philosophy/Doctrine/Logos.md"));
t(ps.length >= 12 && ps.every(p => p.text.length <= S.PIECE_MAX) && ps[1].heading === "The Recognition", "a chapter cut at its sections, none over the limit", `${ps.length} pieces, ${ps[1]?.heading}`);
const long = "## Long\n\n" + Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ` + "word ".repeat(60)).join("\n\n");
const lp = S.pieces(long);
t(lp.length > 1 && lp.every(p => p.heading === "Long" && p.text.length <= S.PIECE_MAX), "a long section cut at paragraphs, keeping its heading", lp.length);

const st = S.emptySitting();
let pos = S.position(st, textOf);
t(pos && pos.book.slug === "philosophical-foundations" && pos.ch === 0 && pos.piece === 0 && pos.chapter.title === "Harmonism", "a first sitting starts at the first chapter");
const n0 = pos.pieceCount;
S.advance(st, 2, textOf);
pos = S.position(st, textOf);
t(n0 > 2 ? pos.ch === 0 && pos.piece === 2 : pos.ch === 1, "two sections taught: the position moves on two", JSON.stringify({ ch: pos.ch, piece: pos.piece, n0 }));
st.piece = pos.pieceCount - 1; S.advance(st, 1, textOf);
pos = S.position(st, textOf);
t(pos.ch === 1 && pos.piece === 0, "the end of a chapter moves to the next chapter's start");
st.ch = pos.chCount - 1; st.piece = 0; const last = S.position(st, textOf); st.piece = last.pieceCount - 1; S.advance(st, 1, textOf);
pos = S.position(st, textOf);
t(pos.b === 1 && pos.ch === 0 && pos.piece === 0, "the end of a volume moves to the next volume", pos.book.slug);
const end = { ...S.emptySitting(), book: S.CURRICULUM.at(-1).slug, ch: 999 };
t(S.position(end, textOf) === null && S.advance(end, 1, textOf) === null && end.done === true, "past the last volume: done");
const gap = { ...S.emptySitting() };
t(S.position(gap, f => f === "Harmonism.md" ? null : textOf(f)).chapter.title === "Harmonic Realism", "a chapter missing from the pack is passed over");

S.choose(st, "the-way-of-health");
pos = S.position(st, textOf);
t(pos.book.slug === "the-way-of-health" && pos.ch === 0 && pos.piece === 0, "a book chosen starts at its beginning");
t(/The Way of Health, chapter 1 of \d+ \(.+\), section 1 of \d+/.test(S.whereLabel(pos)), "where it stands, in words", S.whereLabel(pos));

const blk1 = S.sittingBlock(S.emptySitting(), S.position(S.emptySitting(), textOf));
t(blk1.includes("<sitting>") && blk1.includes("You speak first") && blk1.includes("This is their first sitting") && blk1.includes("chapter 1 of") && blk1.includes("This chapter begins today") && /<section n="1"/.test(blk1) && /<section n="2"/.test(blk1), "the first sitting's block: shape, first-sitting arrival, two sections");
t(/not a therapist/.test(blk1) && /a person or a line they can reach now/.test(blk1) && /Never name the tools/.test(blk1), "the guide's register and the safety lines are in it");
const lg = S.emptySitting(); S.logEntry(lg, { carry: "Breathe before answering", next: "Logos" }); lg.log[0].ts = Date.parse("2026-12-12T08:00:00Z"); S.logEntry(lg, { ended: true });
const blk2 = S.sittingBlock(lg, S.position(lg, textOf), { reading: "<reading_arc>X</reading_arc>" });
t(blk2.includes('2026-12-12: carried "Breathe before answering"; next: Logos') && blk2.includes("ended before its close") && blk2.includes("<reading_arc>X</reading_arc>") && !blk2.includes("first sitting"), "later sittings: the last ones and the canon reading");
t(S.sittingBlock(end, null).includes("taught to its end"), "past the end: says the course is complete");

const a = { ...S.emptySitting(), book: "the-wheel", ch: 3, at: 200, log: [{ ts: 1, carry: "a" }, { ts: 3, carry: "c" }] };
const b = { ...S.emptySitting(), book: "the-convergence", ch: 9, at: 100, log: [{ ts: 2, carry: "b" }, { ts: 3, carry: "c" }] };
const m = S.mergeSitting(a, b);
t(m.book === "the-wheel" && m.ch === 3 && m.log.map(e => e.ts).join() === "1,2,3" && m.at === 200, "two devices: the later position, the logs united");
t(S.TOOLS.map(x => x.name).join() === "lesson_progress,close_sitting", "two tools");
console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
