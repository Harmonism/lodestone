// links.js — the links in a message, opened before Lodestone answers (December 14, 2026).
//
// Lodestone Desktop opens them from this computer (desktop/src/linkread.js); the web app and the
// phone ask harmonism.io (lodestone-read.php), which sees the address and keeps nothing. A post on
// X is read as its text (no video), a YouTube video as its title, channel and, where the site
// allows it, description (not what is said in it), any other page as its text. What was read goes
// to the model in <linked_pages>; what was read and what was not is shown under the reply.
// Settings → Conversation → "Open links I send" turns it off.

export const MAX_LINKS = 3;
const TOTAL_MAX = 24000;

/** The addresses in a message, at most MAX_LINKS, http(s) only, each once, trailing punctuation left off. */
export function linksIn(text, max = MAX_LINKS) {
  const out = [];
  for (const m of String(text || "").matchAll(/\bhttps?:\/\/[^\s<>"'«»]+/gi)) {
    let u = m[0].replace(/[),.;:!?\]}>'"’”]+$/, "");
    try { u = new URL(u).href; } catch { continue; }
    if (!out.includes(u)) out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

/** Opens each link with `read(url)` (the desktop's or the server's), in parallel; never throws. */
export async function readLinks(urls, read) {
  return Promise.all(urls.map(async u => {
    try { const r = await read(u); return r && typeof r === "object" ? { ...r, url: r.url || u } : { url: u, kind: "none", error: "no answer" }; }
    catch (e) { return { url: u, kind: "none", error: /fetch|network|load/i.test(String(e?.message || e)) ? "harmonism.io could not be reached" : String(e?.message || e).slice(0, 160) }; }
  }));
}

/** The block the model reads: what each link held, and plainly what could not be read. */
export function linksBlock(results = []) {
  if (!results.length) return "";
  let left = TOTAL_MAX;
  const parts = results.map((r, i) => {
    if (r.error) return `[${i + 1}] ${r.url}\nNot read: ${r.error}.`;
    const text = String(r.text || "").slice(0, Math.max(0, left)); left -= text.length;
    return `[${i + 1}] ${r.title || r.url} — ${r.url}\nRead: ${r.got || "its text"}.${r.missing ? ` Not read: ${r.missing}.` : ""}\n${text}`;
  });
  return `<linked_pages>
The practitioner's message links to these. They were opened for this turn. Answer from what was read; where something was not read (a video, a picture, a page that would not open), say so in a sentence and do not guess what it holds. If what they want turns on what was not read, ask them to say what it shows or to paste its words.
${parts.join("\n\n")}
</linked_pages>`;
}

/** The line under the reply: what was read from each link, and what was not. */
export function linkLine(r) {
  let host = ""; try { host = new URL(r.url).hostname.replace(/^www\./, ""); } catch {}
  if (r.error) return `Could not open ${host || "the link"}: ${r.error}.`;
  const what = r.kind === "x" ? "the post's text" : r.kind === "youtube" ? (r.got || "the video's title") : (r.got || "the page's text");
  return `Read ${what}${r.title ? ` (${r.title})` : host ? ` (${host})` : ""}${r.missing ? `; not ${r.missing}` : ""}.`;
}
