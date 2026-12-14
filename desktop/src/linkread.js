// linkread.js — a link the practitioner sends, opened from this computer (December 14, 2026).
//
// Lodestone Desktop opens the link itself; the web app and the phone ask harmonism.io's
// lodestone-read.php, which reads the same way. Three kinds:
//   a post on X        its text and author, through X's public oEmbed (publish.x.com): no sign-in,
//                      no video, no images, no replies;
//   a YouTube video    its title, channel and description, from oEmbed and the watch page. What is
//                      said in it is not read: YouTube's captions are not served to a program
//                      without its own app's tokens, and Lodestone does not imitate its app;
//   any other page     its readable text (article or main, else the body's paragraphs).
// Nothing is kept. The answer says what was read and what was not (`got`, `missing`), and the
// app shows it under the reply.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Lodestone";
const MAX_BYTES = 3_000_000, TIMEOUT = 12000;
const TEXT_MAX = 12000;

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…" };
const decode = s => String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const strip = html => decode(String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").trim();

/** The addresses in a message, at most `max`, http(s) only, each once, trailing punctuation left off. */
function linksIn(text, max = 3) {
  const out = [];
  for (const m of String(text || "").matchAll(/\bhttps?:\/\/[^\s<>"'«»]+/gi)) {
    let u = m[0].replace(/[),.;:!?\]}>'"’”]+$/, "");
    try { u = new URL(u).href; } catch { continue; }
    if (!out.includes(u)) out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

/** What kind of link: { kind: "x", id } | { kind: "youtube", id } | { kind: "page" } | null when not to be opened. */
function classify(href) {
  let u; try { u = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (u.username || u.password) return null;
  if (u.port && !["80", "443"].includes(u.port)) return null;
  const h = u.hostname.toLowerCase().replace(/^(www|mobile|m)\./, "");
  if (privateHost(h)) return null;
  if (["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com"].includes(h)) {
    const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{1,25})/);
    return m ? { kind: "x", id: m[2], user: m[1] } : { kind: "page" };
  }
  if (h === "youtu.be") { const id = u.pathname.slice(1).split("/")[0]; return /^[\w-]{11}$/.test(id) ? { kind: "youtube", id } : { kind: "page" }; }
  if (h === "youtube.com" || h === "music.youtube.com") {
    const id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/) || [])[1];
    return id && /^[\w-]{11}$/.test(id) ? { kind: "youtube", id } : { kind: "page" };
  }
  return { kind: "page" };
}

/** Names that are this computer or its network: never opened. */
function privateHost(h) {
  h = String(h || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".") && !h.includes(":")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(":")) return h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h === "::";
  return false;
}

/** X's oEmbed answer → { author, handle, text, date }. */
function xFromOembed(j) {
  const html = String(j?.html || "");
  const p = html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || "";
  const text = strip(p.replace(/<a\b[^>]*>(pic\.twitter\.com\/\w+|https?:\/\/t\.co\/\w+)<\/a>/gi, "").replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1"));
  const media = /pic\.twitter\.com\//i.test(p);
  const handle = (html.match(/\(@([A-Za-z0-9_]{1,15})\)/) || [])[1] || "";
  const date = strip((html.match(/<a\b[^>]*>([^<]*)<\/a>\s*<\/blockquote>/i) || [])[1] || "");
  return { author: String(j?.author_name || ""), handle, text, date, media };
}

/** The watch page → { description, title, channel } from its player response or meta tags. */
function youtubeFromPage(html) {
  html = String(html || "");
  let description = "", title = "", channel = "";
  const m = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
  if (m) { try { description = JSON.parse(`"${m[1]}"`); } catch {} }
  if (!description) description = decode(html.match(/<meta\s+(?:name|property)="(?:og:)?description"\s+content="([^"]*)"/i)?.[1] || "");
  title = decode(html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i)?.[1] || "");
  const c = html.match(/"ownerChannelName":"((?:[^"\\]|\\.)*)"/); if (c) { try { channel = JSON.parse(`"${c[1]}"`); } catch {} }
  return { description: description.trim(), title, channel };
}

/** A page's title and readable text. */
function pageFromHtml(html) {
  html = String(html || "");
  const title = strip(html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i)?.[1] || "") || strip(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
  const desc = strip(html.match(/<meta\s+(?:name|property)="(?:og:)?description"\s+content="([^"]*)"/i)?.[1] || "");
  let h = html.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button|select|template)\b[\s\S]*?<\/\1>/gi, " ");
  const main = h.match(/<(article|main)\b[\s\S]*?<\/\1>/i);
  const body = main ? main[0] : (h.match(/<body\b[\s\S]*<\/body>/i)?.[0] || h);
  const paras = [...body.matchAll(/<(p|h[1-4]|li|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => strip(m[2])).filter(t => t.length > 25);
  let text = paras.length >= 3 ? paras.join("\n\n") : strip(body);
  if (text.length < 200 && desc) text = desc + (text ? "\n\n" + text : "");
  return { title: title.slice(0, 200), text: text.slice(0, TEXT_MAX), cut: text.length > TEXT_MAX };
}

async function get(fetch, url, init = {}) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { ...init, redirect: "follow", signal: ctrl.signal, headers: { "User-Agent": UA, "Accept-Language": "en;q=0.9, *;q=0.5", ...(init.headers || {}) } });
    let body = "";
    if (res.body?.getReader) {
      const reader = res.body.getReader(); const chunks = []; let n = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; if (n > MAX_BYTES) { try { reader.cancel(); } catch {} break; } }
      body = new TextDecoder("utf-8").decode(Buffer.concat(chunks.map(c => Buffer.from(c))));
    } else body = (await res.text()).slice(0, MAX_BYTES);
    return { ok: res.ok, status: res.status, url: res.url || url, type: res.headers?.get?.("content-type") || "", body };
  } finally { clearTimeout(t); }
}

/**
 * Opens one link: { url, kind, title, author?, text, got, missing } or { url, kind, error }.
 * `got` says what was read, `missing` what was not ("the video", "what is said in it").
 */
async function readLink(fetch, href) {
  const c = classify(href);
  if (!c) return { url: href, kind: "none", error: "an address on this computer or its network, which Lodestone does not open" };
  try {
    if (c.kind === "x") {
      const r = await get(fetch, "https://publish.x.com/oembed?omit_script=1&dnt=true&url=" + encodeURIComponent(`https://x.com/${c.user}/status/${c.id}`), { headers: { Accept: "application/json" } });
      if (!r.ok) return { url: href, kind: "x", error: r.status === 404 ? "the post is deleted, private or from a protected account" : `X answered ${r.status}` };
      const p = xFromOembed(JSON.parse(r.body));
      return { url: href, kind: "x", title: `${p.author}${p.handle ? ` (@${p.handle})` : ""} on X${p.date ? `, ${p.date}` : ""}`, author: p.author, text: p.text || "(no words: the post is only its picture or video)",
        got: "the post's text", missing: p.media ? "its picture or video, and the replies" : "the replies" };
    }
    if (c.kind === "youtube") {
      const watch = `https://www.youtube.com/watch?v=${c.id}`;
      const o = await get(fetch, "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(watch), { headers: { Accept: "application/json" } });
      if (!o.ok) return { url: href, kind: "youtube", error: o.status === 401 || o.status === 403 ? "the video is private or cannot be embedded" : o.status === 404 ? "the video does not exist or was removed" : `YouTube answered ${o.status}` };
      const oj = JSON.parse(o.body);
      let info = { description: "", title: "", channel: "" };
      try { const w = await get(fetch, watch + "&hl=en", { headers: { Accept: "text/html", Cookie: "CONSENT=YES+1; SOCS=CAI" } }); if (w.ok) info = youtubeFromPage(w.body); } catch {}
      const title = oj.title || info.title, channel = oj.author_name || info.channel;
      return { url: href, kind: "youtube", title: `${title}${channel ? ` — ${channel}` : ""} (YouTube)`, author: channel,
        text: info.description ? `Description:\n${info.description.slice(0, TEXT_MAX)}` : "(no description)",
        got: info.description ? "the video's title, channel and description" : "the video's title and channel", missing: "what is said in it" };
    }
    const r = await get(fetch, href, { headers: { Accept: "text/html,application/xhtml+xml,text/plain;q=0.9" } });
    if (!r.ok) return { url: href, kind: "page", error: r.status === 401 || r.status === 403 ? "the site refused (it may need a sign-in)" : r.status === 404 ? "the page does not exist" : `the site answered ${r.status}` };
    if (classify(r.url) === null) return { url: href, kind: "page", error: "it led to an address on this computer or its network" };
    if (/application\/pdf/i.test(r.type)) return { url: href, kind: "page", error: "it is a PDF: attach the file instead" };
    if (!/html|text\/plain/i.test(r.type)) return { url: href, kind: "page", error: `it is not a page (${r.type.split(";")[0] || "unknown type"})` };
    const p = /text\/plain/i.test(r.type) ? { title: "", text: r.body.slice(0, TEXT_MAX), cut: r.body.length > TEXT_MAX } : pageFromHtml(r.body);
    if (p.text.length < 120) return { url: href, kind: "page", title: p.title, error: "the page shows almost no text without a browser (it may need a sign-in or build itself with scripts)" };
    let host = ""; try { host = new URL(r.url).hostname.replace(/^www\./, ""); } catch {}
    return { url: href, kind: "page", title: p.title || host, text: p.text, got: p.cut ? "the beginning of the page's text" : "the page's text", missing: "" };
  } catch (e) {
    return { url: href, kind: c.kind, error: e?.name === "AbortError" ? "it took too long to answer" : "it could not be reached" };
  }
}

module.exports = { readLink, linksIn, classify, privateHost, xFromOembed, youtubeFromPage, pageFromHtml };
