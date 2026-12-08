// test-presence.mjs — "are you there?" and questions told apart by voice (app/js/backchannel.js). node tools/test-presence.mjs "$PWD/app/js"
const { isPresenceCheck, isQuestion, phrasesFor } = await import(process.argv[2] + "/backchannel.js");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
for (const s of ["Are you there?", "are you still there", "Lodestone, are you there?", "Can you hear me?", "Hello?", "You there?", "Tu es là ?", "Vous êtes toujours là ?", "Allô ?", "Tu m'entends ?", "¿Estás ahí?", "Bist du noch da?", "Ci sei?", "Você está aí?", "هل أنت هنا؟"]) t(isPresenceCheck(s), "presence: " + s);
for (const s of ["Hello.", "Hello, I wanted to ask about sleep.", "Are you there in the afternoons usually?", "Is there a way to sleep better?", "Je suis là depuis une heure.", "Hi"]) t(!isPresenceCheck(s), "not presence: " + s);
for (const s of ["What is Dharma?", "Pourquoi je dors mal", "how do I start", "Est-ce que ça marche ?"]) t(isQuestion(s), "question: " + s);
for (const s of ["I slept badly again last night and I feel heavy.", "J'ai mal dormi cette nuit."]) t(!isQuestion(s), "statement: " + s);
for (const l of ["en", "fr", "es", "it", "pt", "de", "ar"]) t(phrasesFor(l).here?.length >= 2, "here phrases: " + l);
t(phrasesFor("ru").here.length === 0, "no words for unknown languages");
console.log(`${ok} passed, ${bad} failed`);
