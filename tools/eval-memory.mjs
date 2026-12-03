// eval-memory.mjs — measure Lodestone's memory of a person: recall across conversations (presence.js
// pickRecall) and the life book (lifebook.js), on tools/memory-eval.json, with the on-device meaning model
// the app uses. Written December 3, 2026, with the memory changes it measures.
//
//   node tools/eval-memory.mjs [-v]
//
// Two configurations on the same person:
//   before  as Lodestone was until December 3, 2026: passages embedded alone, no time or person in the
//           pick, and a life book where a fact that changed sits beside the old one (both lines live,
//           as the learning cadence's "add rather than replace" left them)
//   after   passages embedded with their context (title, people, pillar), the time a message names
//           filtering what is recalled, the people it names letting in what concerns them, and
//           superseded lines kept out of the life book block
// Categories follow LongMemEval (Wu et al., ICLR 2025): single (a fact kept once), multi (a thread
// across conversations), update (a fact that changed), temporal (a time named), abstain (never said).
//   recall    a case with wanted passages gets at least `min` of them (default 1)
//   clean     no passage it should not get (`not`), and for abstain cases nothing at all
//   book      the life book block holds every `lb_want` and no `lb_not`
// Cases are synthetic: no real person's memory belongs in this file. Cases on a real memory, taken with
// the person's leave, go in tools/memory-eval.local (never published), in the same shape.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { pipeline, env } = await import("@huggingface/transformers");
env.allowRemoteModels = false; env.localModelPath = path.join(ROOT, "app/vendor/models/");
const presence = await import("../app/js/presence.js");
const lifebook = await import("../app/js/lifebook.js");
const verbose = process.argv.includes("-v");

const files = [path.join(ROOT, "tools/memory-eval.json"), path.join(ROOT, "tools/memory-eval.local")].filter(f => fs.existsSync(f));
const ex = await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
const memo = new Map();
const embed = async t => { if (!memo.has(t)) memo.set(t, (await ex("query: " + t, { pooling: "mean", normalize: true })).data); return memo.get(t); };

// The life book as it stood before: a changed fact beside the old one, both live, no marks.
const unmarked = text => String(text).split("\n").map(l => l.replace(/<!--[\s\S]*?-->/g, "").replace(/~~(.*?)~~/g, "$1").replace(/\s+$/, "")).join("\n");

const totals = {};
for (const file of files) {
  const set = JSON.parse(fs.readFileSync(file, "utf8"));
  const now = new Date(set.now).getTime();
  const people = book => book.filter(e => /(^|\/)People\//i.test(e.rel)).map(e => ({ name: e.title, keys: e.keys }));
  for (const mode of ["before", "after"]) {
    const book = set.lifebook.map((n, i) => lifebook.parseEntry(n.rel, mode === "after" ? n.text : unmarked(n.text), i));
    const folks = mode === "after" ? people(book) : [];
    const index = [];
    for (const th of set.threads) th.said.forEach(([at, text], i) => index.push({ key: `${th.id}:${i}`, th: th.id, ts: new Date(at).getTime(), kind: "said", text }));
    for (const it of index) {
      const title = set.threads.find(t => t.id === it.th).title;
      if (mode === "after") {
        it.ctx = presence.recallContext({ title, people: presence.peopleIn(it.text, folks), pillar: lifebook.guessPillar(it.text) || "" });
        it.v = await embed(it.ctx ? `${it.ctx}\n${it.text}` : it.text);
      } else it.v = await embed(it.text);
    }
    for (const c of set.cases) {
      const q = await embed(c.q);
      const picked = presence.pickRecall(index, q, { exclude: "now", text: c.q, ...(mode === "after" ? { range: presence.timeRange(c.q, now), people: folks } : {}) });
      const got = picked.map(p => p.key);
      const sel = lifebook.selectEntries(book, [c.q], new Map());
      const block = mode === "after" ? lifebook.lifeBookBlock(sel, 4000)
        : (sel.length ? `<life_book>\n${sel.map(e => `[${e.title}]\n${e.body}`).join("\n\n")}\n</life_book>` : "");   // the old block read the body as written
      const r = { cat: c.cat };
      if (c.want) r.recall = got.filter(k => c.want.includes(k)).length >= (c.min || 1);
      if (c.not || c.abstain) r.clean = c.abstain ? got.length === 0 : !got.some(k => c.not.includes(k));
      if (c.lb_want || c.lb_not) r.book = (c.lb_want || []).every(s => block.includes(s)) && !(c.lb_not || []).some(s => block.includes(s));
      const T = (totals[mode] ??= {}), C = (T[c.cat] ??= { n: 0, ok: 0 });
      const checks = ["recall", "clean", "book"].filter(k => k in r);
      C.n++; if (checks.every(k => r[k])) C.ok++;
      if (verbose) console.log(`${mode.padEnd(6)} ${c.cat.padEnd(8)} ${checks.map(k => `${k}:${r[k] ? "ok" : "MISS"}`).join(" ").padEnd(30)} ${c.q.slice(0, 60)}  → ${got.join(", ") || "(nothing recalled)"}`);
    }
  }
}
const cats = ["single", "multi", "update", "temporal", "abstain"];
console.log(`\n${"".padEnd(8)}${cats.map(c => c.padStart(10)).join("")}${"all".padStart(10)}`);
for (const mode of ["before", "after"]) {
  const T = totals[mode] || {};
  const all = Object.values(T).reduce((a, b) => ({ n: a.n + b.n, ok: a.ok + b.ok }), { n: 0, ok: 0 });
  console.log(`${mode.padEnd(8)}${cats.map(c => (T[c] ? `${T[c].ok}/${T[c].n}` : "-").padStart(10)).join("")}${`${all.ok}/${all.n}`.padStart(10)}`);
}
