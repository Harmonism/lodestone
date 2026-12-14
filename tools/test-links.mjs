// test-links.mjs — links in a message (app/js/links.js) and the desktop's reader (desktop/src/linkread.js), offline.
// node tools/test-links.mjs "$PWD"
import { createRequire } from "node:module";
const root = process.argv[2];
const L = await import(root + "/app/js/links.js");
const R = createRequire(import.meta.url)(root + "/desktop/src/linkread.js");
let ok = 0, bad = 0; const t = (c, m, d = "") => { if (c) ok++; else { bad++; console.log("FAIL", m, d); } };

const msg = "regarde https://x.com/partokiya/status/2128867772893475016/video/1?a=g7ZAv3mfKb&s=46, et (https://youtu.be/dQw4w9WgXcQ). Puis https://en.wikipedia.org/wiki/Logos. Et https://example.com/4";
const u = L.linksIn(msg);
t(u.length === 3 && u[0].endsWith("&s=46") && u[1] === "https://youtu.be/dQw4w9WgXcQ" && u[2] === "https://en.wikipedia.org/wiki/Logos", "three links at most, punctuation left off", JSON.stringify(u));
t(L.linksIn("same https://a.org/x and https://a.org/x").length === 1, "a link given twice is opened once");
t(L.linksIn("no link, only www.example.com").length === 0, "a bare name is not a link");
t(JSON.stringify(R.linksIn(msg)) === JSON.stringify(u), "the desktop finds the same links");

t(R.classify(u[0]).kind === "x" && R.classify("https://twitter.com/jack/status/20").id === "20", "X posts, short ids too");
t(R.classify("https://www.youtube.com/watch?v=dQw4w9WgXcQ").kind === "youtube" && R.classify("https://youtube.com/shorts/dQw4w9WgXcQ").id === "dQw4w9WgXcQ", "YouTube, shorts too");
for (const x of ["http://localhost:3000", "http://127.0.0.1/", "http://192.168.1.1/admin", "http://169.254.169.254/", "http://intranet/", "https://a:b@example.com/", "https://example.com:8443/", "http://[::1]/"]) t(R.classify(x) === null, "not opened: " + x);

const oe = { author_name: "Parviz Partokiya", html: '<blockquote><p lang="fa" dir="rtl">یکی از عجیب‌ترین و جالبترین ویدئوهایی که دیدم <a href="https://t.co/R">pic.twitter.com/RnUtJ98tkh</a></p>&mdash; Parviz Partokiya (@Partokiya) <a href="https://x.com/P/status/1">December 4, 2026</a></blockquote>' };
const x = R.xFromOembed(oe);
t(x.text === "یکی از عجیب‌ترین و جالبترین ویدئوهایی که دیدم" && x.handle === "Partokiya" && x.media && x.date === "December 4, 2026", "X: the words, not the picture link", JSON.stringify(x));
const y = R.youtubeFromPage('<meta property="og:title" content="A &amp; B"><script>{"shortDescription":"One\\nTwo \\"three\\"","ownerChannelName":"Chan"}</script>');
t(y.description === 'One\nTwo "three"' && y.channel === "Chan" && y.title === "A & B", "YouTube: description and channel from the page", JSON.stringify(y));
const p = R.pageFromHtml('<title>T</title><nav><p>Menu menu menu menu menu menu menu menu</p></nav><article><p>First paragraph long enough to keep here.</p><p>Second paragraph long enough to keep here.</p><p>Third paragraph &amp; entity, long enough.</p></article><footer><p>Footer footer footer footer footer footer</p></footer>');
t(p.title === "T" && p.text.includes("& entity") && !p.text.includes("Menu") && !p.text.includes("Footer"), "a page: its text, no menu or footer", p.text);

// readLink with a fake fetch: X, YouTube without its page, a page, a refusal, a PDF
const fake = async (url) => {
  const res = (status, body, type) => ({ ok: status < 300, status, url, headers: { get: () => type }, text: async () => body });
  if (url.startsWith("https://publish.x.com/oembed")) return res(200, JSON.stringify(oe), "application/json");
  if (url.startsWith("https://www.youtube.com/oembed")) return res(200, JSON.stringify({ title: "Song", author_name: "Singer" }), "application/json");
  if (url.startsWith("https://www.youtube.com/watch")) return res(429, "sorry", "text/html");
  if (url.includes("/pdf")) return res(200, "%PDF", "application/pdf");
  if (url.includes("/locked")) return res(403, "no", "text/html");
  return res(200, "<article>" + "<p>A sentence long enough to be kept as text, again.</p>".repeat(6) + "</article><title>Page</title>", "text/html");
};
const rx = await R.readLink(fake, u[0]);
t(rx.kind === "x" && rx.got === "the post's text" && /video/.test(rx.missing) && rx.title.startsWith("Parviz Partokiya (@Partokiya) on X"), "X read: what was and was not", JSON.stringify(rx));
const ry = await R.readLink(fake, "https://youtu.be/dQw4w9WgXcQ");
t(ry.kind === "youtube" && ry.title === "Song — Singer (YouTube)" && ry.got === "the video's title and channel" && ry.missing === "what is said in it", "YouTube with its page refused: title and channel, and says so", JSON.stringify(ry));
const rp = await R.readLink(fake, "https://example.org/article");
t(rp.kind === "page" && rp.got === "the page's text" && rp.text.includes("A sentence"), "a page read");
t(/sign-in/.test((await R.readLink(fake, "https://example.org/locked")).error) && /PDF/.test((await R.readLink(fake, "https://example.org/pdf")).error), "a refusal and a PDF say why");
t(/not open|does not open/.test((await R.readLink(fake, "http://10.0.0.1/")).error), "a private address is never fetched");

// the block and the line
const block = L.linksBlock([rx, ry, { url: "https://example.org/locked", kind: "page", error: "the site refused (it may need a sign-in)" }]);
t(block.startsWith("<linked_pages>") && block.includes("Read: the post's text. Not read: its picture or video, and the replies.") && block.includes("Not read: the site refused") && block.includes("do not guess"), "the model is told what was read, what was not, and not to guess");
t(L.linkLine(rx) === "Read the post's text (Parviz Partokiya (@Partokiya) on X, December 4, 2026); not its picture or video, and the replies.", "the line for an X post", L.linkLine(rx));
t(L.linkLine(ry) === "Read the video's title and channel (Song — Singer (YouTube)); not what is said in it.", "the line for a video", L.linkLine(ry));
t(L.linkLine({ url: "https://example.org/locked", error: "the site refused (it may need a sign-in)" }) === "Could not open example.org: the site refused (it may need a sign-in).", "the line for a refusal");
const many = await L.readLinks(["https://a.org", "https://b.org"], async u2 => { if (u2.includes("b")) throw new TypeError("Failed to fetch"); return { url: u2, kind: "page", text: "x" }; });
t(many[0].kind === "page" && many[1].error === "harmonism.io could not be reached", "one link failing never stops the others");
const big = L.linksBlock([{ url: "https://a.org", title: "A", text: "x".repeat(20000) }, { url: "https://b.org", title: "B", text: "y".repeat(20000) }]);
t(big.length < 26000, "the links together are held to the budget", big.length);
console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
