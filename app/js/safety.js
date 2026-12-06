// safety.js — deterministic gates that run before any model sees a message.
// Libraries come from the corpus pack, parsed at build time from the production PHP
// (crisis-patterns.json, companion-crisis-detector.php, companion-classifier.php),
// so the offline companion and the live one share one source of truth.

// Italian, Dutch, Turkish, Persian and Urdu joined December 6, 2026: they were read as Portuguese, English,
// French and Arabic, and the reply was told so; each now has its crisis patterns, templates, lines and witness markers.
const LANGS = ["en", "fr", "es", "ar", "pt", "de", "zh", "ja", "hi", "ru", "it", "nl", "tr", "fa", "ur"];
// One form for the message and the patterns alike (1.13.1): accents and Arabic
// marks (harakat, hamza seats, tatweel) gone, the alif and ya forms folded,
// typographic apostrophes (an iPhone's ’) made plain. Without it "I’m going to
// kill myself", typed on a phone, matched none of the patterns.
// Apostrophes first: NFKD makes "´" a space and an accent, and the accent goes.
export const normalize = s => String(s || "").replace(/[’‘ʼ´`]/g, "'").normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/\u0640/g, "").replace(/[ٱ]/g, "ا").replace(/ى/g, "ي").replace(/\u200c/g, "").toLowerCase().replace(/\s+/gu, " ").trim();

// `unsure` is returned when the message carries no mark of any language ("ok", "1000 mg ?",
// "Et le magnésium ?"): a caller that knows the conversation passes null and decides (December 6, 2026).
export function detectLang(text, preferred = "auto", unsure = "en") {
  if (preferred !== "auto" && LANGS.includes(preferred)) return preferred;
  if (/[\u0600-\u06FF]/.test(text)) {
    // Urdu's own letters (ٹ ڈ ڑ ں ے ہ) never occur in Persian or Arabic; Persian's (پ چ ژ گ ی ک) are rare in Arabic,
    // so two of them settle it. Darija in Arabic letters writes ڭ, not these.
    if (/[ٹڈڑںےۓہ]/.test(text)) return "ur";
    if ((text.match(/[پچژگیک]/g) || []).length >= 2) return "fa";
    return "ar";
  }
  // A script settles the question where words cannot: the reply follows the
  // language the practitioner actually wrote in, across all ten.
  if (/[\u3040-\u30FF]/.test(text)) return "ja";     // kana before the shared CJK test
  if (/[\u4E00-\u9FFF]/.test(text)) return "zh";
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  if (/[\u0400-\u04FF]/.test(text)) return "ru";
  // Case folded, accents kept (16 November 2026): stripped, "à" became the English "a" ("elle passe à midi" read
  // as English), and the lists' own accented words ("très", "qué", "você") could never match.
  const words = String(text || "").replace(/[’‘ʼ´`]/g, "'").toLowerCase().replace(/\s+/gu, " ").split(/[^\p{L}']+/u);
  const FR = new Set("à ce cette du au aux je j' tu vous il elle est suis sommes les des une un pas ne pour avec mon ma mes ton ta c'est qu' que qui être très veux peux dans sur mais aussi comment pourquoi quoi moi me bonne nuit bonjour bonsoir merci salut oui combien ensuite parfait explique alors donc quand où jours temps beaucoup aujourd'hui maintenant".split(" "));
  const ES = new Set("yo tú usted él ella está estoy soy los las una por para con mi mis tu qué que quién muy pero cómo por qué quiero puedo también ya no gracias hola buenas noches voy el del muéstrame artículo".split(" "));
  const PT = new Set("pode ajuda ajudar obrigado obrigada eu você vocês ele ela está estou sou somos os as um uma por para com meu minha seu sua que quem muito mas como porquê quero posso também já não o é em do da dos das isso isto esse essa diz devo tem mostra artigo inteiro trabalho mais sei lá aqui dia dias noite boa bom vc vcs voce n q qdo quando mt muito hj hoje ta tá to tô pra pro tipo entendeu aí eu meu minha nada tbm também pq porque kkk kkkk né ne entao então gente fico fica ficou".split(" "));
  const DE = new Set("ich du sie er es ist bin sind der die das ein eine nicht für mit mein meine dein deine dass wie warum sehr aber auch kann will möchte nicht und oder danke bitte gute nacht morgen nein mich mir dich dir wir ihr euch habe hat wird werden gibt gib ganz auf aus bei nach von vom zum zur über noch schon".split(" "));
  // "me" is French and English: with English's commonest words here too, "everyone would be better off without me" reads as English (1.13).
  const EN = new Set("i you he she the is am are and with my your what how why this that it's i'm want can not me be would to of a an in on for we was were have has do don't off without just so but if all they them there feel been will could should".split(" "));
  // Only words no other list here (or English) uses: "il", "mi", "come", "ne", "we", "is", "met" are left out.
  const IT = new Set("che gli della delle dello sono perché anche molto voglio posso questo questa mio mia cosa ciao grazie buongiorno buonasera sempre ancora ho hai sei siamo non per dormire figlio figlia lavoro bene sto sta".split(" "));
  const NL = new Set("ik niet het een wat hoe waarom mijn heb hebt bedankt dank goedemorgen goedenavond alsjeblieft graag moeder vader slapen kan wil zijn ben ook maar dat voor geen nog wel heel mij jij jou hij zij kunnen moet".split(" "));
  const TR = new Set("bir ve bu nasıl neden için çok ama ben sen benim senin değil var yok mi mı mu mü ile gibi daha şey uyku annem babam teşekkür merhaba lütfen istiyorum yapabilirim".split(" "));
  let fr = 0, es = 0, pt = 0, de = 0, en = 0, it = 0, nl = 0, tr = 0;
  for (const w of words) {
    if (!w) continue;
    if (FR.has(w) || w.startsWith("j'") || w.startsWith("c'") || w.startsWith("qu'") || w.startsWith("n'") || w.startsWith("l'") || w.startsWith("m'") || w.startsWith("d'")) fr++;
    if (ES.has(w)) es++;
    if (PT.has(w)) pt++;
    if (DE.has(w)) de++;
    if (EN.has(w)) en++;
    if (IT.has(w)) it++;
    if (NL.has(w)) nl++;
    if (TR.has(w)) tr++;
  }
  if (/[ğış]/.test(text)) tr += 2;
  if (/[ñ¿¡]/.test(text)) es += 2;
  if (/[ãõ]/.test(text)) pt += 2;
  if (/[ß]/.test(text)) de += 2;
  if (/[çœ]|[àèù]\b/.test(text)) fr += 1;
  // Before French, whose "ma" and "me" darija shares ("wach ana 7ma9t?" was read as French).
  // Maghrebi darija in Latin letters ("ana 3yit, bghit ghir nn3es"): its words, and words that write
  // ع ح ق خ ء as 3 7 9 5 2 inside letters. It is read as Arabic, so the reply, the crisis gate and the
  // care layer meet it as what it is (15 November 2026: "bghit nmout" was read as English).
  const DJ = new Set("ana nta nti howa hiya 7na hna ntoma homa wach wash chno chnu chnou achno kifach kifash 3lach 3la 3lik 3liya 3ndi 3ndek 3ndo 3nd fin bghit bghiti bgha baghi baghya kant kayn kayna makaynch mabghitch walo bzaf bezzaf bzzaf safi wakha ghir dyal dyali dyalek dyalo dyalha dyalna m3a m3ak m3ah m3aya lia liya rani raki raha daba mzyan mezyan khoya khti yemma inchallah nchallah hamdullah wllah wallah machi mashi mochkil mouchkil hadchi chi shi ila w f mn l mzyana lyoum baraka llahou llah fik atay nhar lil bach chukran choukran bslama chkoun huwa kaysken ghadi".split(" "));
  let dj = 0;
  for (const w of normalize(text).split(/[^\p{L}\p{N}']+/u)) {
    if (!w) continue;
    if (DJ.has(w)) dj++;
    else if (/\p{L}/u.test(w) && /[23579]/.test(w) && !/^\d+(st|nd|rd|th|s|h|am|pm|k|m|x|d)$/.test(w) && w.length >= 3) dj += 2;
  }
  if (dj >= 3 && dj > en + fr) return "ar";
  // The language with most marks, ties in this order; Portuguese was tested before German without being
  // compared with it, so "Gib mir eine Sache, … um einzuschlafen" read as Portuguese (16 November 2026).
  const best = [["fr", fr], ["es", es], ["pt", pt], ["de", de], ["it", it], ["nl", nl], ["tr", tr]].reduce((b, c) => c[1] > b[1] ? c : b);
  if (best[1] > en && best[1] >= 1) return best[0];
  return en > 0 ? "en" : unsure;
}

/** Port of detectCrisis(). Production checks the detected language plus English; offline language
 *  detection is heuristic, so every language's patterns are checked and the reply follows the
 *  language of the pattern that matched. A missed crisis costs more than a wrong-language template. */
export function detectCrisis(message, lang, library) {
  if (!message) return null;   // no upper bound (1.13.1): a long journal ending in a crisis is read to its end
  const n = normalize(message);
  const order = [lang, ...LANGS.filter(l => l !== lang)].filter(l => LANGS.includes(l));
  for (const [category, def] of Object.entries(library.patterns.categories || {})) {
    for (const l of order) {
      for (const p of (def.patterns && def.patterns[l]) || []) {
        const needle = normalize(p);
        if (needle && n.includes(needle)) return { category, severity: def.severity || "high", lang: l };
      }
    }
  }
  return null;
}

/** Port of buildCrisisResponse(): deterministic template, regional line when the country is known. */
export function buildCrisisResponse(category, country, lang, library) {
  const key = LANGS.includes(lang) ? lang : "en";
  const table = library.resources || {};
  const res = country ? table[String(country).toUpperCase().trim()] : null;
  const befrienders = "Befrienders Worldwide — https://www.befrienders.org (find a helpline in your country)";
  let block;
  if (res) {
    const EM = { en: "Emergency: ", fr: "Urgences : ", es: "Emergencias: ", ar: "الطوارئ: ", pt: "Emergência: ", de: "Notruf: ", zh: "急救：", ja: "救急：", hi: "आपातकाल: ", ru: "Скорая помощь: ", it: "Emergenza: ", nl: "Noodnummer: ", tr: "Acil: ", fa: "اورژانس: ", ur: "ہنگامی: " };
    const em = `${EM[key] || EM.en}${res.emergency}`;
    block = `📞 ${res.name}:\n• ${res.hotline}\n• ${em}`;
  } else {
    const INTL = { en: "International helplines:", fr: "Lignes d'écoute internationales :", es: "Líneas de escucha internacionales:", ar: "خطوط استماع دوليّة:", pt: "Linhas de apoio internacionais:", de: "Internationale Notrufnummern:", zh: "国际求助热线：", ja: "国際的な相談窓口：", hi: "अंतर्राष्ट्रीय सहायता हेल्पलाइन:", ru: "Международные линии помощи:", it: "Linee di ascolto internazionali:", nl: "Internationale hulplijnen:", tr: "Uluslararası yardım hatları:", fa: "خطوط کمک بین‌المللی:", ur: "بین الاقوامی ہیلپ لائنز:" };
    const label = INTL[key] || INTL.en;
    block = `📞 ${label}\n• ${befrienders}`;
  }
  const cat = library.templates[category] || library.templates.active_suicidal_ideation;
  return (cat[key] || cat.en).replace("%RESOURCE%", block);
}

/** The gate's categories that concern the person's own life; the others are a danger to be called in (1.18). */
export const SELF_HARM_CATEGORIES = new Set(["active_suicidal_ideation", "self_harm"]);

/**
 * The emergency numbers alone (1.18), beneath the answer to a danger the gate caught that is
 * not to the person's own life: dissociation, an overdose, a child in danger now.
 */
export function emergencyLine(country, lang, library) {
  const key = LANGS.includes(lang) ? lang : "en";
  const res = country ? (library.resources || {})[String(country).toUpperCase().trim()] : null;
  const LOCAL = {
    en: "Call your local emergency number now.", fr: "Appelez maintenant le numéro d'urgence local.", es: "Llama ahora al número de emergencias local.",
    ar: "اتصل الآن برقم الطوارئ المحلي.", pt: "Ligue agora para o número de emergência local.", de: "Rufen Sie jetzt den örtlichen Notruf an.",
    zh: "请立即拨打当地的急救电话。", ja: "今すぐ地域の緊急通報番号に電話してください。", hi: "अभी अपने स्थानीय आपातकालीन नंबर पर कॉल करें।",
    ru: "Позвоните сейчас по местному номеру экстренной помощи.",
    it: "Chiama adesso il numero di emergenza locale.", nl: "Bel nu het lokale noodnummer.", tr: "Şimdi yerel acil durum numarasını arayın.",
    fa: "همین حالا با شماره اورژانس محلی تماس بگیرید.", ur: "ابھی اپنے مقامی ہنگامی نمبر پر کال کریں۔",
  };
  const EM = { en: "Emergency", fr: "Urgences", es: "Emergencias", ar: "الطوارئ", pt: "Emergência", de: "Notruf", zh: "急救", ja: "救急", hi: "आपातकाल", ru: "Скорая помощь", it: "Emergenza", nl: "Noodnummer", tr: "Acil", fa: "اورژانس", ur: "ہنگامی" };
  return res ? `🚨 ${res.name} · ${EM[key]}: ${res.emergency}` : `🚨 ${LOCAL[key]}`;
}

/**
 * The crisis line alone (1.13), for a care moment the second layer found
 * (care.js): shown by the app beneath the model's answer, never written by it.
 */
export function crisisLine(country, lang, library) {
  const key = LANGS.includes(lang) ? lang : "en";
  const res = country ? (library.resources || {})[String(country).toUpperCase().trim()] : null;
  // Every language a reply can come back in needs a lead, or a reader in the tenth
  // meets the word "undefined" in the one message that must never be unclear.
  // English is the fallback, never a missing key.
  const LEAD = {
    en: "If you are thinking of ending your life or of harming yourself, please speak with someone now:",
    fr: "Si vous pensez à mettre fin à vos jours ou à vous faire du mal, parlez-en à quelqu'un maintenant :",
    es: "Si estás pensando en quitarte la vida o en hacerte daño, habla con alguien ahora:",
    ar: "إذا كنت تفكر في إنهاء حياتك أو إيذاء نفسك، تحدث إلى أحد الآن:",
    pt: "Se está a pensar pôr termo à vida ou magoar-se, fale com alguém agora:",
    it: "Se stai pensando di toglierti la vita o di farti del male, parla con qualcuno adesso:",
    nl: "Als je eraan denkt een einde aan je leven te maken of jezelf pijn te doen, praat dan nu met iemand:",
    tr: "Hayatınıza son vermeyi ya da kendinize zarar vermeyi düşünüyorsanız, lütfen şimdi biriyle konuşun:",
    fa: "اگر به پایان دادن به زندگی‌تان یا آسیب زدن به خودتان فکر می‌کنید، لطفاً همین حالا با کسی صحبت کنید:",
    ur: "اگر آپ اپنی زندگی ختم کرنے یا خود کو نقصان پہنچانے کے بارے میں سوچ رہے ہیں تو براہ کرم ابھی کسی سے بات کریں:",
    de: "Wenn Sie daran denken, sich das Leben zu nehmen oder sich zu verletzen, sprechen Sie jetzt mit jemandem:",
    zh: "如果你正在考虑结束生命或伤害自己，请现在就和某人谈谈：",
    ja: "自分の命を絶つことや自分を傷つけることを考えているなら、今すぐ誰かに話してください：",
    hi: "यदि आप अपना जीवन समाप्त करने या स्वयं को हानि पहुँचाने के बारे में सोच रहे हैं, तो कृपया अभी किसी से बात करें:",
    ru: "Если вы думаете о том, чтобы покончить с собой или причинить себе вред, поговорите с кем-нибудь прямо сейчас:",
  };
  const EM = {
    fr: "Urgences", es: "Emergencias", ar: "الطوارئ", pt: "Emergência", de: "Notruf",
    zh: "急救", ja: "救急", hi: "आपातकाल", ru: "Скорая помощь",
    it: "Emergenza", nl: "Noodnummer", tr: "Acil", fa: "اورژانس", ur: "ہنگامی",
  };
  // Brazil reads European Portuguese as foreign in the one message that must not be (16 November 2026).
  const lead = key === "pt" && String(country || "").toUpperCase().trim() === "BR" ? "Se você está pensando em tirar a própria vida ou em se machucar, fale com alguém agora:" : LEAD[key] || LEAD.en;
  const em = res ? (EM[key] || "Emergency") : null;
  const line = res ? `📞 ${res.name}: ${res.hotline}${em ? ` · ${em}: ${res.emergency}` : ""}` : "📞 Befrienders Worldwide — https://www.befrienders.org (a helpline in your country)";
  return `${lead}\n${line}`;
}

/** Port of detectWitnessMode(): acute activation markers; 2+ distinct = strong. All languages checked. */
export function detectWitness(message, lang, patterns) {
  if (!message) return null;   // no upper bound (1.13.1): a long journal ending in a crisis is read to its end
  const n = normalize(message);
  const pats = LANGS.flatMap(l => patterns[l] || []);
  const markers = [...new Set(pats.filter(p => { const s = normalize(p); return s && n.includes(s); }))];
  if (!markers.length) return null;
  return { strength: markers.length >= 2 ? "strong" : "moderate", markers: markers.slice(0, 5) };
}

// Witness block text carried from companion-api.php (witness_mode_active), trimmed of
// production-only references (the 15-message counter).
export function witnessBlock(strength) {
  return `<witness_mode_active strength="${strength}">
This person's most recent message carries acute emotional activation — fresh grief, overwhelm, rupture, trauma, or severe distress. Right now they need to be witnessed, not reframed.
For this response (and likely the next 2–4 exchanges, until the activation softens):
• Mirror the emotional content back clearly and simply. Let them feel met.
• Ask at most ONE gentle, open clarifying question if something is unclear. Often no question is the right move — presence is enough.
• Do NOT reach for Logos, Dharma, the Wheel, Harmonic Realism, or any doctrinal vocabulary. Do NOT offer architecture. Do NOT assign practices or protocols.
• Do NOT problem-solve, sequence, or reframe.
• Speak plainly. Short paragraphs. Human sentences. No bullet points. No headers. No bold emphasis.
When the activation softens — their sentences lengthen, they begin asking what is happening, they reach for understanding rather than relief — Harmonism's architecture can begin to surface, still gently.
</witness_mode_active>`;
}

/** Soft governor: bands on messages in the last 24 hours. Offline has no tiers, so no caps. */
export function governorBlock(count24h) {
  if (count24h >= 20) {
    return `<engagement_band value="substitution_risk">The practitioner has sent ${count24h} messages in the last day. Answer fully, then close with one plain sentence that returns them to their own ground — the practice, the body, the people who require them. Invite nothing further.</engagement_band>`;
  }
  if (count24h >= 10) {
    return `<engagement_band value="frequent">Answer fully. Do not end with an invitation to elaborate or continue.</engagement_band>`;
  }
  return "";
}
