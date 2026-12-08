// test-opening.mjs — after a reaction is said by voice, the answer's own acknowledgement is not said again (backchannel.js openingCut).
// node tools/test-opening.mjs "$PWD/app/js"
const { openingCut } = await import(process.argv[2] + "/backchannel.js");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
const spoken = (out, final) => { const c = openingCut(out, final); return c == null ? null : out.slice(c); };
t(spoken("Yes, exactly. The breath comes first.") === "The breath comes first.", "a plain yes is dropped");
t(spoken("Oh, that is hard. Tell me more.") === "Tell me more.", "a sympathetic opening is dropped");
t(spoken("Je t'entends. Ce que tu portes est lourd.") === "Ce que tu portes est lourd.", "in French");
t(spoken("Sí, claro. Primero la respiración.") === "Primero la respiración.", "in Spanish");
t(spoken("The Wheel has eight pillars. Presence is at its centre.") === "The Wheel has eight pillars. Presence is at its centre.", "substance is kept");
t(spoken("Yes, the vaccine schedule should not be started before anything else is weighed.", true)?.startsWith("Yes"), "a long first sentence that answers is kept");
t(spoken("Yes", false) === null && spoken("Yes.", false) === null, "undecided while the first sentence may go on");
t(spoken("Yes. ", false) === "", "decided once the sentence is closed");
t(spoken("Yes.", true) === "", "decided at the end");
t(spoken("Okay so here is a long opening without any punctuation that keeps going and going past ninety chars", false) !== null, "decided when no sentence ends early");
t(spoken("Yesterday I said it. Go on.") === "Yesterday I said it. Go on.", "a word starting like an acknowledgement is not one");
console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
