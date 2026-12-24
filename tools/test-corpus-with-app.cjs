// Lodestone Desktop: the corpus goes with the app (desktop/src/updates.js).
//   a corpus fetched before the installed version was built no longer stands in place of the shipped one;
//   the download of a new version fetches the published corpus, and nothing when it is already held.
// Usage: node tools/test-corpus-with-app.cjs     (no network: harmonism.io is a stand-in)
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const { Updates } = require("../desktop/src/updates.js");
let failed = 0;
const check = (n, ok) => { console.log((ok ? "PASS " : "FAIL ") + n); if (!ok) failed++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "corpus-with-app-"));
const pack = (text, built_at) => ({ text, runtime: { pack: { built_at, corpus_hash: crypto.createHash("sha256").update(text).digest("hex").slice(0, 16) } } });
const put = (dir, p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "corpus.json"), p.text); fs.writeFileSync(path.join(dir, "runtime.json"), JSON.stringify(p.runtime)); };
const old = pack("old", "2026-12-01T00:00:00Z"), mid = pack("shipped", "2026-12-10T00:00:00Z"), now = pack("published", "2026-12-20T00:00:00Z");
let asked = [];
const fetch = async u => {
  const f = u.split("/corpus/")[1]; asked.push(f);
  if (f === "runtime.json") return new Response(JSON.stringify(now.runtime));
  if (f === "corpus.json") return new Response(now.text);
  return new Response("", { status: 404 });
};
const make = name => new Updates({ fetch, dir: path.join(tmp, name), bundledCorpus: path.join(tmp, "bundled"), site: {}, getAuth: () => null, appVersion: "1", platform: "x", catalog: {} });
(async () => {
  put(path.join(tmp, "bundled"), mid);
  let u = make("none"); check("nothing fetched: the shipped corpus", u.corpusRoot() === u.bundledCorpus);
  put(path.join(tmp, "newer", "corpus"), now); u = make("newer"); check("a corpus fetched since the version was built is kept", u.corpusRoot() === u.corpusDir);
  put(path.join(tmp, "older", "corpus"), old); u = make("older"); check("one fetched before it gives way to the shipped corpus", u.corpusRoot() === u.bundledCorpus);
  check("a new version's download brings the published corpus", await u.corpusWithApp() === true && u.corpusRoot() === u.corpusDir && u.localRuntime().corpus_hash === now.runtime.pack.corpus_hash);
  asked = []; check("already held: nothing is downloaded", await u.corpusWithApp() === false && asked.join() === "runtime.json");
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
