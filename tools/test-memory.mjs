// test-memory.mjs — the memory changes of December 3, 2026, without a window: the observation log
// (prompt.js), recall's time, people and context (presence.js).   node tools/test-memory.mjs
// The life book's provenance, supersession and lint are in test-lifebook.mjs; the measure is eval-memory.mjs.
import { renderObservations, appendObservations, observeRequest, reflectRequest, logForRecall, isObservationLog, logWords, summaryBlock } from "../app/js/prompt.js";
import { timeRange, peopleIn, recallContext, pickRecall, RECALL_CV } from "../app/js/presence.js";
let pass = 0, fail = 0; const ok = (c, w) => { if (c) pass++; else { fail++; console.log("FAIL", w); } };

// ── the observation log ──
const obs = renderObservations('<think>x</think>{"observations":[{"date":"2026-11-02","weight":"high","text":"takes 400 mg magnesium glycinate · at night"},{"text":"wants less screen time"},{"date":"bad","weight":"urgent","text":"x y"},{"text":""}]}', "2026-12-03");
ok(obs === "2026-11-02 · high · takes 400 mg magnesium glycinate, at night\n2026-12-03 · medium · wants less screen time\n2026-12-03 · medium · x y", "JSON observations become dated, weighed lines: " + JSON.stringify(obs));
ok(isObservationLog(obs) && !isObservationLog("Working on: sleep"), "a log is told from the older record");
ok(renderObservations('{"observations":[]}') === "", "nothing new: nothing appended");
ok(renderObservations("- wakes at 3\n2026-10-01 · low · walks daily", "2026-12-03") === "2026-12-03 · medium · wakes at 3\n2026-10-01 · low · walks daily", "prose kept as medium lines, log lines as they are");
ok(renderObservations('{"working_on":["sleep"],"about_them":["400 mg"]}', "2026-12-03").startsWith("2026-12-03 · medium · Working on: sleep"), "an old-format record from the model is not lost");
const log = appendObservations("Working on: sleep\nAbout them: 400 mg", obs, "2026-12-03");
ok(log.split("\n")[0] === "2026-12-03 · high · Earlier record of this conversation: Working on: sleep; About them: 400 mg" && log.endsWith("x y"), "an older record is kept as the log's first line");
ok(appendObservations(obs, "2026-12-04 · low · z") === obs + "\n2026-12-04 · low · z", "the log grows by appending, what was written unchanged");
const req = observeRequest({ previous: obs, turns: [{ role: "user", content: "I stopped the magnesium.", ts: Date.UTC(2026, 9, 12, 12) }, { role: "assistant", content: "Noted.", ts: Date.UTC(2026, 9, 12, 12), meta: { sources: ["a.md"] } }], titleOf: () => "Sleep" });
ok(req[0].content.startsWith("You write the record") && /Already observed:\n2026-11-02 · high/.test(req[1].content) && req[1].content.includes("(2026-10-12) Practitioner: I stopped the magnesium.") && req[1].content.includes("Lodestone [drew on: Sleep]"), "the observer sees what is observed and each turn's day");
ok(/what it replaces/.test(req[0].content), "the observer is told to write a change as what it replaces");
ok(reflectRequest(obs)[1].content.includes(obs) && /half its length/.test(reflectRequest(obs)[0].content), "the reflector condenses the whole log");
ok(logForRecall("2026-01-01 · low · aaa\n2026-01-02 · high · bbb\n2026-01-03 · medium · ccc", 60) === "2026-01-02 · high · bbb\n2026-01-03 · medium · ccc", "recall takes high observations first, low ones not at all");
ok(logWords(obs) > 10 && summaryBlock(obs).startsWith("<conversation_summary>\n2026-11-02"), "the log goes out as the conversation_summary block");

// ── time ──
const now = Date.UTC(2026, 11, 3, 12);
const r = q => { const x = timeRange(q, now); return x ? new Date(x.from).toISOString().slice(0, 10) + ".." + new Date(x.to).toISOString().slice(0, 10) : null; };
ok(r("what did I say last summer") === "2026-06-01..2026-09-01", "last summer: " + r("what did I say last summer"));
ok(r("l'hiver dernier") === "2025-12-01..2026-03-01", "l'hiver dernier: " + r("l'hiver dernier"));
ok(r("en mars") === "2026-03-01..2026-04-01" && r("in May 2025") === "2025-05-01..2025-06-01", "a month, with or without its year");
ok(r("in December") === "2026-12-01..2026-12-04", "the current month runs to now");
ok(r("I may come") === null && r("the summer is hot") === null && r("en 2031") === null, "no time where none is named");
ok(r("hace dos semanas")?.startsWith("2026-11-09") && r("yesterday") === "2026-12-02..2026-12-03", "relative times (\"two weeks ago\" reaches half a unit further back)");

// ── people and context ──
const folks = [{ name: "Karim", keys: ["Karim", "my brother", "mon frère"] }, { name: "Mother", keys: ["maman", "Salwa"] }];
ok(JSON.stringify(peopleIn("Comment va mon frère ? et Maman", folks)) === '["Karim","Mother"]', "people named by any of their keys, accents and case aside");
ok(peopleIn("Karimova called", folks).length === 0, "a name inside another word is not the person");
ok(recallContext({ title: "Sleep", people: ["Karim"], pillar: "Health" }) === "“Sleep” · about Karim · Health" && recallContext({}) === "", "the context line");
ok(RECALL_CV === 2, "the context version");
// pickRecall: time filters, a person lets in, context words count
const v = (...xs) => Float32Array.from(xs);
const idx = [
  { key: "a", th: "t1", ts: Date.UTC(2026, 6, 1), text: "We went to the sea in Essaouira", v: v(1, 0) },
  { key: "b", th: "t2", ts: Date.UTC(2026, 9, 1), text: "The sea again, in October", v: v(1, 0) },
  { key: "c", th: "t3", ts: Date.UTC(2026, 9, 1), text: "He lost his job", ctx: "“Work” · about Karim", v: v(0.81, Math.sqrt(1 - 0.81 * 0.81)) },
];
const q = v(1, 0);
ok(pickRecall(idx, q, { text: "the sea", range: timeRange("last summer", now) }).map(x => x.key).join() === "a", "a time named keeps out what was said at another time");
ok(pickRecall(idx, q, { text: "how is my brother" }).every(x => x.key !== "c"), "below the floor, nothing about the person without the person named");
ok(pickRecall(idx, q, { text: "how is my brother", people: folks }).some(x => x.key === "c"), "the person named lets in what concerns them, found by the context");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
