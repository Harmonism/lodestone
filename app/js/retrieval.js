// retrieval.js — hybrid retrieval over the on-device corpus.
//   1. BM25 keyword search with production's synonym expansion (companion-rag.php)
//   2. Semantic search over precomputed multilingual-e5-small vectors (optional)
//   3. Rank fusion weighted 0.7 semantic / 0.3 keyword, as in production.
// Nothing here touches the network.

const K1 = 1.2, B = 0.75;
const SEM_W = 0.7, KW_W = 0.3, RRF_K = 60;
// Tuned on a 59-question set (tools/eval-retrieval.mjs; Oct 25, 2026):
// AGG — an article that several passages point to is likelier the topic than a lone passage;
//   each chunk is lifted by its article's best score plus AGG × its second (AGG/2 × third).
// CUT — a passage stays only within this fraction of the best fused score, so the slots
//   after the topic's own passages are not filled with whatever ranked sixth.
// FLOOR — the best semantic match below this means the corpus does not treat the question
//   (a pizzeria, a capital city, a country it has no article on): nothing is retrieved.
// CONT — a follow-up that borrows the previous question lifts the articles the last reply drew on.
const AGG = 0.5, CUT = 0.8, FLOOR = 0.80, CONT = 0.3;

// œ and æ do not decompose: « cœur », « sœur » stayed whole and missed the synonym table (December 6, 2026).
const norm = s => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae");
const words = s => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");

function stem(w) {
  // Conservative English suffix folding, applied identically to query and corpus.
  if (w.length <= 4) return w;
  if (w.endsWith("ies") && w.length > 5) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length > 6) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length > 5) return w.slice(0, -2);
  if (w.endsWith("es") && w.length > 5 && /(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/** Does the message ask to read an article in full ("read the whole article", "the full text of …", "in full")? */
export const wantsWhole = text =>
  /\b(whole|entire|full|complete)\s+(text|article|paper|piece|essay|thing)\b|\b(read|show|give|bring|pull)\b[^.?!]{0,40}\b(in full|in its entirety|end to end|from start to finish|all of it)\b|\bin full\b|\bend to end\b/i.test(text || "") || WHOLE_OTHER.test(text || "");
// The same ask in the other nine languages (16 November 2026: « l'article entier » got passages, and the reply offered to read what it did not have).
const WHOLE_OTHER = /article (entier|complet|en entier|intégral)|tout l['’]article|texte (intégral|complet)|art[ií]culo (completo|entero)|todo el art[ií]culo|artigo (completo|inteiro)|o artigo todo|(ganzen|ganze|vollständigen|vollständige|kompletten|komplette) (artikel|text)|artikel (vollständig|komplett|ganz)|المقال كامل|كامل المقال|النص الكامل|всю статью|статью (целиком|полностью)|весь текст|全文|整篇文章|記事全体|記事を全部|पूरा लेख|पूरा आर्टिकल/iu;
const WHOLE_OTHER_G = new RegExp(WHOLE_OTHER.source, "giu");

/** Does the message point back at the conversation rather than name a topic ("your last message", "that article", "review it"), or open on a short continuation ("and for women?", "why?", "what about the evening?")? */
export const isFollowUp = text =>
  /^\s*(and|but|so|or|also|then|what about|how about|why|why not|same|and if|what if)\b[^.?!]{0,40}[.?!]?\s*$/i.test(text || "") ||
  /\b(your|the)\s+(last|previous|earlier|above)\s+(message|reply|answer|response)\b|\b(that|this|the)\s+(article|piece|paper|passage|section)\b|\b(review|revise|redo|rewrite|continue|elaborate|expand)\s+(on\s+)?(that|it|this|your|the)\b/i.test(text || "") || wantsWhole(text);

/** What a whole-article request is about, once the request is taken out ("l'article entier sur le sommeil" → "sommeil"),
 *  or "" for a bare one ("send me the whole article"), which points back at the conversation (16 November 2026). */
const WHOLE_ASK = /\b(whole|entire|full|complete)\s+(text|article|paper|piece|essay|thing)\b|\b(in full|in its entirety|end to end|from start to finish|all of it)\b/giu;
const REQUEST_WORDS = new Set(("send read give show bring pull please the about can you could would whole entire full complete text article articles paper piece essay thing all from start finish end its entirety " +
  "envoie envoyer envoyez moi lis lire lisez donne donner montre montrer veux voudrais sil plait plaît stp merci sur les des une pour peux pouvez tu vous entier entière complet intégral texte tout tout " +
  "schick schicken schicke mir gib zeig zeige lies bitte möchte ich will einen den das die der über ganzen ganze artikel vollständig vollständigen komplett komplette kannst du " +
  "quiero dame envíame enviame manda mándame lee léeme muestra muéstrame muestrame enséñame enseñame por favor sobre del el los las artículo articulo completo entero texto todo puedes " +
  "quero manda envie mostra artigo inteiro sobre do da dos das por favor me pode " +
  "أرسل ارسل لي من فضلك عن المقال كامل كاملا النص الكامل أريد اريد " +
  "пришли пришлите мне пожалуйста про о всю статью целиком полностью весь текст покажи дай").split(" "));
// Chinese and Japanese put no space between words: their request words are taken out as strings.
const CJK_ASK = /给我看看|给我看|请|发给我|关于|的全文|全文|整篇文章|文章|を全部|全部|見せて|読ませて|について|の記事|記事全体|記事/gu;
export function wholeTopic(text) {
  const rest = String(text || "").replace(WHOLE_ASK, " ").replace(WHOLE_OTHER_G, " ").replace(CJK_ASK, " ").replace(/的(?=\s|$)/gu, " ");
  const words = rest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !REQUEST_WORDS.has(w) && !/^(l|d|s|m|t|qu)$/.test(w));
  const left = words.filter(w => /[\u3040-\u30FF\u4E00-\u9FFF]/.test(w) || w.length > 2);
  return left.join(" ");
}

// A country article answers a question about that country, and nothing else (16 November 2026). The meaning
// model draws Spanish to the Spanish-quoting country articles: "¿le doy una nalgada?" retrieved Mexico, Peru
// and Spain. Names in the ten languages, nouns and adjectives; "x*" is a word beginning, the rest whole words
// or, in scripts without spaces between words, plain substrings; "_" joins a name of two words.
const COUNTRY_NAMES = {
  "Brazil": "brazil* bresil* brasil* البرازيل 巴西 ブラジル бразил* ब्राज़ील",
  "Canada": "canad* montreal* quebec* toronto vancouver كندا 加拿大 カナダ канад* कनाडा",
  "China": "china chine chinese chinois* chino chinoise chinesisch* china's الصين 中国 中國 中華 китай* चीन",
  "Egypt": "egypt* egipt* egito agypt* مصر 埃及 エジプト египет* मिस्र",
  "France": "france francais* francia frances* franzos* frankreich franca فرنسا 法国 フランス франци* फ़्रांस",
  "Gabon": "gabon* الغابون 加蓬 ガボン габон*",
  "Greece": "greece grece grec grecque greek grecia griech* grega grego اليونان 希腊 ギリシャ греци* यूनान",
  "India": "india inde indien indienne indian hindu* hindou* الهند 印度 インド инди* भारत",
  "Indonesia": "indonesi* إندونيسيا 印尼 インドネシア индонези*",
  "Iran": "iran iranian* iranien* persia* persan* إيران 伊朗 イラン иран* ईरान",
  "Italy": "italy ital* إيطاليا 意大利 イタリア итали* इटली",
  "Japan": "japan* japon* japao japones* 日本 اليابان япони* जापान",
  "Mexico": "mexic* mexiq* mexik* المكسيك 墨西哥 メキシコ мексик* मेक्सिको",
  "Peru": "peru peruan* peruvi* perou peruvien* بيرو 秘鲁 ペルー перу* पेरू",
  "Portugal": "portug* البرتغال 葡萄牙 ポルトガル португал*",
  "Russia": "russia* russie russe russes russland russisch* rusia ruso rusa rusos russo russa روسيا 俄罗斯 ロシア росси* русск* रूस",
  "Saudi Arabia": "saudi* saoudi* saudita* سعودية السعودية 沙特 サウジ саудов*",
  "South Korea": "korea* coree* corea* koreia* korean* كوريا 韩国 韓国 한국 коре*",
  "Spain": "spain spanish espagne espagnol* espana espanol* spanien spanisch* espanha espanhol* إسبانيا 西班牙 スペイン испани*",
  "Thailand": "thailand* thailande* tailandia thai thaï ไทย تايلاند 泰国 таиланд*",
  "Tibet": "tibet* التبت 西藏 チベット тибет*",
  "Turkey": "turkey turquie turquia turkei turkiye turkish turc turque turco turca تركيا 土耳其 トルコ турци* турец*",
  "UK": "uk britain british britannique* britanic* britisch* england angleterre royaume-uni inglaterra reino_unido بريطانيا 英国 イギリス британи* англи*",
  "USA": "usa america american americain* americano* amerika* etats-unis estados_unidos eua أمريكا الولايات_المتحدة 美国 アメリカ америк* сша",
  "Vietnam": "vietnam* viet_nam فيتنام 越南 ベトナム вьетнам*",
};
const fold = s => String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
function namesCountry(text, country) {
  const t = fold(text);
  return (COUNTRY_NAMES[country] || country.toLowerCase()).split(" ").map(w => w.replace(/_/g, " ")).some(w => {
    if (/[^\u0000-\u024F]/.test(w) && !/[\u0400-\u04FF]/.test(w)) return t.includes(w);
    const stem = fold(w.replace(/\*$/, "")), pre = w.endsWith("*");
    return new RegExp(`(?:^|[^\\p{L}])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${pre ? "" : "(?![\\p{L}])"}`, "u").test(t);
  });
}

export class Retriever {
  constructor({ corpus, runtime, embeddings }) {
    this.articles = corpus.articles;
    this.chunks = corpus.chunks;
    this.stop = new Set(runtime.retrieval.stop_words);
    this.syn = runtime.retrieval.synonyms;
    this.emb = embeddings;
    this.embedQuery = null; // async (text) => Float32Array, set when semantic is ready
    this._build();
  }

  tokens(text) {
    const out = [];
    for (const raw of norm(text).split(/[^\p{L}\p{N}]+/u)) {
      if (raw.length < 3 || this.stop.has(raw)) continue;
      out.push(stem(raw));
    }
    return out;
  }

  _build() {
    const t0 = performance.now();
    const N = this.chunks.length;
    this.len = new Float32Array(N);
    const post = new Map(); // term -> [chunkIdx, tf, chunkIdx, tf, ...]
    let total = 0;
    const titleTok = this.articles.map(a => this.tokens(a.t));
    for (let i = 0; i < N; i++) {
      const [a, h, s, e] = this.chunks[i];
      const toks = this.tokens(h + " " + this.articles[a].x.slice(s, e));
      // title terms count double: an article's title is its strongest claim of topic
      for (const t of titleTok[a]) toks.push(t, t);
      this.len[i] = toks.length; total += toks.length;
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      for (const [t, f] of tf) {
        let p = post.get(t);
        if (!p) post.set(t, (p = []));
        p.push(i, f);
      }
    }
    this.post = post;
    this.avg = total / Math.max(1, N);
    // Titles a practitioner can ask for by name: the part before " — ", as
    // whole words, and only with two topic words or more, so that "Water" or
    // "Love" never takes over an ordinary question.
    // Country articles (World/Civilizations/): kept only when the question names the country.
    this.country = new Map(this.articles.map((x, i) => [i, x.p && x.p.startsWith("World/Civilizations/") ? x.t.replace(/ and Harmonism$/, "") : null]).filter(([, c]) => c));
    this.first = new Map(); // article -> its first chunk with content
    for (let i = N - 1; i >= 0; i--) if (!this._stub(i)) this.first.set(this.chunks[i][0], i);
    this.named = [];
    this.articles.forEach((a, i) => {
      const t = a.t.split(" — ")[0];
      if (this.tokens(t).length >= 2 && this.first.has(i)) this.named.push([" " + words(t) + " ", i]);
    });
    // A titled subject ("Hitler: The Demonized Hero") names its article on its own when
    // its words are rare, capitalised names: asking about Hitler names that article.
    this.subjects = [];
    this.articles.forEach((a, i) => {
      const head = a.t.split(":")[0].trim();
      if (head === a.t || !this.first.has(i)) return;
      const hs = this.tokens(head);
      if (!hs.length || hs.length > 2) return;
      if (hs.every(t => this._tokenRare(t) && this._tokenCap(t) >= 0.7)) this.subjects.push([" " + words(head) + " ", i]);
    });
    this.buildMs = Math.round(performance.now() - t0);
  }

  _expand(query) {
    const base = this.tokens(query);
    const terms = new Map();
    for (const t of base) terms.set(t, Math.max(terms.get(t) || 0, 1));
    for (const w of norm(query).split(/[^\p{L}\p{N}]+/u)) {
      const s = this.syn[w];
      if (!s) continue;
      for (const x of s.split(" ")) {
        const st = stem(x);
        if (!terms.has(st)) terms.set(st, 0.5);
      }
    }
    return terms;
  }

  bm25(query, limit = 60) {
    const terms = this._expand(query);
    const N = this.chunks.length;
    const scores = new Map();
    for (const [t, qw] of terms) {
      const p = this.post.get(t);
      if (!p) continue;
      const df = p.length / 2;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (let j = 0; j < p.length; j += 2) {
        const i = p[j], f = p[j + 1];
        const s = idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * this.len[i] / this.avg));
        scores.set(i, (scores.get(i) || 0) + qw * s);
      }
    }
    // gentle priority prior from index-vault's compute_weight (canon > bridge > applied)
    const out = [];
    for (const [i, s] of scores) out.push([i, s * (1 + 0.02 * (this.articles[this.chunks[i][0]].w || 0))]);
    out.sort((x, y) => y[1] - x[1]);
    return out.slice(0, limit);
  }

  /** Articles whose title the text names, longest title first (indexes into `articles`). */
  asked(text) {
    const nq = " " + words(text) + " ";
    const out = [];
    for (const [, a] of [...this.named, ...this.subjects].filter(([t]) => nq.includes(t)).sort((x, y) => y[0].length - x[0].length))
      if (!out.includes(a)) out.push(a);
    return out;
  }

  /** An orientation line or footer pointer ("*See also: …*"): no substance of its own. */
  _stub(i) {
    const [a, h, s, e] = this.chunks[i];
    const t = this.articles[a].x.slice(s, e).trim();
    if (/^\*+\s*See also:/i.test(t)) return true;
    if (h) return false;
    return t.length < 300 && /^\*[^*]/.test(t);   // 300: build-corpus.py's LEADIN_MAX
  }

  /** Does the query contain a term rare enough to stand on its own? */
  _isSpecific(query) {
    const N = this.chunks.length;
    for (const t of this.tokens(query)) {
      const p = this.post.get(t);
      if (p && p.length / 2 <= N * 0.02) return true;
    }
    return false;
  }

  /**
   * The names in a query: terms rare enough to stand on their own (the test
   * _isSpecific applies) that the corpus mostly writes with a capital — Tawhid,
   * Saudi, Naples — as against rare common words such as "fix" or "issue".
   */
  _names(query) {
    const out = new Set();
    for (const t of this.tokens(query)) {
      if (this._tokenRare(t) && this._tokenCap(t) >= 0.7) out.add(t);
    }
    return out;
  }

  /** Does a term stand out in the corpus (rare enough to carry the question by itself)? */
  _tokenRare(t) {
    const p = this.post.get(t);
    return !!p && p.length / 2 <= this.chunks.length * 0.02;
  }

  /** How often the corpus writes a term with a capital, among its matches. */
  _tokenCap(t) {
    this._cap = this._cap || new Map();
    if (!this._cap.has(t)) {
      const p = this.post.get(t);
      let up = 0, all = 0;
      if (p) for (let j = 0; j < p.length; j += 2) {
        const [a, h, s, e] = this.chunks[p[j]];
        for (const w of (h + " " + this.articles[a].x.slice(s, e)).match(/[\p{L}\p{M}\p{N}]+/gu) || []) {
          if (w.length < 3 || stem(norm(w)) !== t) continue;
          all++; if (/^\p{Lu}/u.test(w)) up++;
        }
      }
      this._cap.set(t, all ? up / all : 0);
    }
    return this._cap.get(t);
  }

  /** How often a chunk's own text and heading use any of `terms` (title doubling left out). */
  _count(i, terms) {
    if (!terms.size) return 0;
    const [a, h, s, e] = this.chunks[i];
    let n = 0;
    for (const t of this.tokens(h + " " + this.articles[a].x.slice(s, e))) if (terms.has(t)) n++;
    return n;
  }

  async semantic(query, limit = 60) {
    if (!this.emb || !this.embedQuery) return [];
    const qv = await this.embedQuery(query);
    const { q, scales, meta } = this.emb;
    const D = meta.dims, N = meta.count;
    const out = new Array(N);
    for (let i = 0; i < N; i++) {
      let dot = 0; const o = i * D;
      for (let d = 0; d < D; d++) dot += q[o + d] * qv[d];
      out[i] = [i, dot * scales[i]];
    }
    out.sort((x, y) => y[1] - x[1]);
    return out.slice(0, limit);
  }

  /**
   * Retrieve for a practitioner turn.
   * @param {string} query current message
   * @param {object} opt { k, maxChars, perArticle, context, follow, prior } context = previous user message, used when
   *   the current one is a follow-up with no topic words of its own (production's conversation-continuity gap);
   *   prior = article indexes the previous reply was given, lifted when context is carried.
   * @returns {{hits: object[], mode: string, none: boolean}} none: the corpus holds nothing close to the question.
   */
  async retrieve(query, { k = 3, maxChars = 4200, perArticle = 2, context = "", follow = false, prior = [], semanticMs = 0 } = {}) {
    // A short question is usually a follow-up ("why?", "and then?") that only
    // makes sense with the previous turn attached. But a short question can also
    // be completely specific — "Explain Tawhid." is two tokens — and attaching
    // the previous turn then hands the whole query to the previous topic: asked
    // after a question about hydration, "Explain Tawhid." retrieved five
    // hydration passages and nothing about Tawhid. So context is attached only
    // when the query carries no distinctive term of its own, or opens as a
    // continuation (isFollowUp, passed as `follow`).
    let q = query, carried = false;
    if (context && (follow || (this.tokens(query).length < 3 && !this._isSpecific(query)))) { q = context + " " + query; carried = true; }
    const [kw, sem] = await Promise.all([
      this.bm25(q),
      // By voice nobody waits twenty seconds for the meaning model (semanticMs): past it, the words alone answer.
      (semanticMs ? Promise.race([this.semantic(q), new Promise((_, no) => setTimeout(() => no(new Error("semantic search too slow")), semanticMs))]) : this.semantic(q)).catch(e => { this.semanticError = String(e && e.message || e); return []; }),
    ]);
    const asked = this.asked(query).slice(0, 2);
    // Nothing in the corpus is close: say so rather than hand over the least-distant passages.
    if (sem.length && sem[0][1] < FLOOR && !asked.length) return { hits: [], mode: "hybrid", none: true };

    const fused = new Map();
    kw.forEach(([i], r) => fused.set(i, (fused.get(i) || 0) + KW_W / (RRF_K + r)));
    sem.forEach(([i], r) => fused.set(i, (fused.get(i) || 0) + SEM_W / (RRF_K + r)));
    const byArt = new Map();
    for (const [i, v] of fused) { const a = this.chunks[i][0]; (byArt.get(a) || byArt.set(a, []).get(a)).push(v); }
    const artScore = new Map();
    for (const [a, l] of byArt) { l.sort((x, y) => y - x); artScore.set(a, l[0] + AGG * (l[1] || 0) + AGG / 2 * (l[2] || 0)); }
    for (const [i, v] of fused) fused.set(i, v + artScore.get(this.chunks[i][0]));
    if (carried && prior.length) {
      const pr = new Set(prior), top = Math.max(...fused.values());
      for (const [i, v] of fused) if (pr.has(this.chunks[i][0])) fused.set(i, v + CONT * top);
    }
    let scored = [...fused].sort((a, b) => b[1] - a[1]);
    if (scored.length) { const top = scored[0][1]; scored = scored.filter(([, v]) => v >= CUT * top); }
    let ranked = scored.map(([i]) => i);

    // An article asked for by name opens the list with its own opening passage;
    // the longest title named wins, at most two articles.
    if (asked.length) ranked = [...asked.map(a => this.first.get(a)), ...ranked];

    // A rare term in the question ("Tawhid", "Saudi") is what it is about. A
    // passage that names it once in passing, or not at all, is not about it, and
    // handed to the model it becomes "what the corpus says": asked the root issue
    // in a country the corpus has no article on, the fifth slot went to a sleep
    // article's aside on that country's clock, and the reply called the
    // timezone a second root. So when the
    // question carries a name, a passage stays only if it uses it twice or
    // more, or once while being among the three closest in meaning. Only names
    // count (_names): rare common words such as "fix" or "issue" open no gate. An
    // article asked for by name is exempt.
    const names = this._names(query);
    // A name that is a small part of a long question is not what it is about: "Sunday" and "Sam" in a
    // question about a newborn's vaccines, "Dad" in one about chlorine dioxide, gated out every passage
    // (the simulation of 15 November 2026: 37 of 100 turns reached the model with no corpus). Where the
    // names are at most a quarter of five or more distinct terms and the gate leaves nothing, the
    // ranking stands ungated; a short question about a name ("the best restaurant in Lyon") keeps the gate.
    const terms = new Set(this.tokens(query));
    const minor = names.size && terms.size >= 5 && names.size / terms.size <= 0.25;
    const semTop = new Set(sem.slice(0, 3).map(([i]) => i));
    const about = i => {
      if (!names.size || asked.includes(this.chunks[i][0])) return true;
      const n = this._count(i, names);
      return n >= 2 || n === 1 && semTop.has(i);
    };

    let perArt, seen, picked, chars;
    for (const gated of minor ? [true, false] : [true]) {
    perArt = new Map(); seen = new Set(); picked = []; chars = 0;
    for (const i of ranked) {
      if (seen.has(i)) continue;
      seen.add(i);
      if (gated && !about(i)) continue;
      const [a, h, s, e] = this.chunks[i];
      if (this.country.has(a) && !asked.includes(a) && !namesCountry(query + " " + context, this.country.get(a))) continue;
      if ((perArt.get(a) || 0) >= perArticle) continue;
      if (this._stub(i)) continue;
      const text = this.articles[a].x.slice(s, e).trim();
      if (chars + text.length > maxChars && picked.length) continue;
      perArt.set(a, (perArt.get(a) || 0) + 1);
      picked.push({ chunk: i, article: a, heading: h, text });
      chars += text.length;
      if (picked.length >= k) break;
    }
    if (picked.length) break;
    }
    // Nothing picked is nothing found: none, so the turn says so (backbone § XIII) instead of a silent empty block.
    return { hits: picked, mode: sem.length ? "hybrid" : "keyword", none: !picked.length };
  }

  /** The <vault_knowledge> block when retrieval found nothing close to the question. */
  formatNone() {
    return `<vault_knowledge>\nNo passage in the Harmonism corpus stored on this device is close to the practitioner's latest message: the corpus does not treat it directly.\n</vault_knowledge>`;
  }

  /** Format hits as the <vault_knowledge> block. */
  format(hits) {
    if (!hits.length) return "";
    const parts = hits.map((h, n) => {
      const a = this.articles[h.article];
      return `[${n + 1}] "${a.t}"${h.heading ? ` — ${h.heading}` : ""}${a.l === "canon" ? " (canonical)" : ""}\nURL: ${a.u}\n${h.text.replace(/^#{1,6}\s+/gm, "")}`;
    });
    return `<vault_knowledge>\nExcerpts from Harmonism articles stored on this device, found by matching the practitioner's latest message. A passage can name the subject without treating it. These articles exist; cite by title those you draw on.\n\n${parts.join("\n\n")}\n</vault_knowledge>`;
  }

  /** Title search for the library. */
  searchArticles(query, limit = 40) {
    if (!query.trim()) return [];
    const hits = this.bm25(query, 200);
    const seen = new Map();
    for (const [i, s] of hits) {
      const a = this.chunks[i][0];
      seen.set(a, Math.max(seen.get(a) || 0, s));
    }
    const nq = norm(query);
    for (let a = 0; a < this.articles.length; a++) {
      if (norm(this.articles[a].t).includes(nq)) seen.set(a, (seen.get(a) || 0) + 100);
    }
    return [...seen].sort((x, y) => y[1] - x[1]).slice(0, limit).map(([a]) => a);
  }
}

/** The article a whole-article request names (16 November 2026, round 3). A topic alone ("sono", "jeûne") is too little for the
 *  embedding in a language the corpus is not written in, and the whole sentence carries the request's own words ("show me the
 *  whole article on fasting" found Purification): an article cited earlier in the conversation and found by either comes
 *  first, then the topic's best that the sentence also finds, then the topic's best in English and the sentence's in any other
 *  language. Returns an article index, or -1. */
export async function wholeArticle(retriever, text, { lang = "en", prevPaths = [], rag = {} } = {}) {
  const topic = wholeTopic(text);
  if (!topic) return -1;
  const opts = { ...rag, context: "", follow: false, prior: [] };
  const top = r => r.none ? [] : [...new Set(r.hits.map(h => h.article))].slice(0, 5);
  // In another language, a topic word the synonym table carries is asked in its English ("ayuno" → "fasting"); English
  // words keep their own ("fasting" has an entry of its own, toward Purification).
  const asked = lang === "en" ? topic : topic.split(" ").map(w => (retriever.syn?.[norm(w)] || "").split(" ")[0] || w).join(" ");
  const T = top(await retriever.retrieve(asked, opts)), F = top(await retriever.retrieve(text, opts));
  const prev = new Set(prevPaths);
  return [...T, ...F].find(a => prev.has(retriever.articles[a].p)) ?? T.find(a => F.includes(a)) ?? (lang === "en" ? T[0] ?? F[0] : F[0] ?? T[0]) ?? -1;
}
