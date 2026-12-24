// corpus.js — the downloadable corpus pack. Fetched once, kept on the device,
// updated with a new version of the app (main.js corpusFollowsApp) or when the practitioner asks.

import { blobs, kv } from "./store.js";

const CACHE = "lodestone-corpus-v1";
// The pack's cache before November 24, 2026: carried into CACHE once, then removed,
// so a practitioner never downloads the library twice. Removed only once every
// file has been copied; a failure leaves it for the next try.
const OLD_CACHE = "munai-corpus-v1";
let carried = null;
async function openPack() {
  if (!carried) carried = (async () => {
    try {
      if (!(await caches.has(OLD_CACHE))) return;
      const from = await caches.open(OLD_CACHE), to = await caches.open(CACHE);
      for (const req of await from.keys()) {
        if (await to.match(req)) continue;
        const res = await from.match(req);
        if (res) await to.put(req, res);
      }
      await caches.delete(OLD_CACHE);
    } catch (e) { carried = null; console.warn("[corpus] earlier cache not carried yet:", e); }
  })();
  await carried;
  return caches.open(CACHE);
}
const BASE = new URL("../corpus/", import.meta.url);
const FILES = {
  runtime: "runtime.json",
  corpus: "corpus.json",
  embMeta: "embeddings.json",
  emb: "embeddings.bin",
};
const hasCache = () => typeof caches !== "undefined";

async function fetchWithProgress(url, onProgress, init = {}) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(got, total);
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function putLocal(name, bytes) {
  if (hasCache()) {
    const c = await openPack();
    await c.put(new Request(new URL(name, BASE)), new Response(bytes));
  } else {
    await blobs.set("corpus/" + name, bytes);
  }
}

async function delLocal(name) {
  if (hasCache()) { const c = await openPack(); await c.delete(new Request(new URL(name, BASE))); }
  else await blobs.del("corpus/" + name);
}

// The vectors' length as their description gives it: the int8 vectors, then one float32 scale each.
const embBytes = m => m.scales_offset + m.count * 4;
const embShapeOk = m => Number.isInteger(m?.count) && Number.isInteger(m?.dims) && m.scales_offset === m.count * m.dims && m.scales_offset % 4 === 0;

async function getLocal(name) {
  if (hasCache()) {
    const c = await openPack();
    const r = await c.match(new Request(new URL(name, BASE)));
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  }
  return (await blobs.get("corpus/" + name)) || null;
}

export async function isInstalled() {
  return !!(await kv.get("pack")) && !!(await getLocal(FILES.corpus)) && !!(await getLocal(FILES.runtime));
}

export async function hasSemanticLocal() {
  return !!(await getLocal(FILES.emb)) && !!(await getLocal(FILES.embMeta));
}

/** Download the pack. onProgress(kind, fraction, label). */
export async function install({ semantic = true, onProgress = () => {} } = {}) {
  const rt = await fetchWithProgress(new URL(FILES.runtime, BASE), null, { cache: "no-store" });
  const runtime = JSON.parse(new TextDecoder().decode(rt));
  const corpus = await fetchWithProgress(new URL(FILES.corpus, BASE), (g, t) =>
    onProgress("corpus", t ? g / t : 0, mb(g)), { cache: "no-store" });
  await putLocal(FILES.corpus, corpus);
  await putLocal(FILES.runtime, rt);
  onProgress("corpus", 1, mb(corpus.length));

  let semOk = false;
  if (semantic) {
    try {
      const metaBytes = await fetchWithProgress(new URL(FILES.embMeta, BASE), null, { cache: "no-store" });
      const meta = JSON.parse(new TextDecoder().decode(metaBytes));
      if (meta.corpus_hash === runtime.pack.corpus_hash) {
        const emb = await fetchWithProgress(new URL(FILES.emb, BASE), (g, t) =>
          onProgress("semantic-vectors", t ? g / t : 0, mb(g)), { cache: "no-store" });
        if (!embShapeOk(meta) || emb.length !== embBytes(meta)) throw new Error(`the vectors arrived incomplete (${emb.length} of ${embBytes(meta)} bytes)`);
        // The old description goes first and the new one last (December 16, 2026): a description written
        // before its vectors, then the vectors refused (a full phone) or cut off (the app closed), left a
        // description of 12,293 passages over the old 11,895 vectors, and Lodestone could not start.
        await delLocal(FILES.embMeta);
        await putLocal(FILES.emb, emb);
        await putLocal(FILES.embMeta, metaBytes);
        semOk = true;
      }
    } catch (e) {
      console.warn("[corpus] embeddings unavailable:", e.message);
    }
  }
  await kv.set("pack", { ...runtime.pack, semantic: semOk, installed_at: Date.now() });
  return { runtime, semantic: semOk };
}

/** Load the installed pack from the device (no network). */
export async function load() {
  const [c, r] = await Promise.all([getLocal(FILES.corpus), getLocal(FILES.runtime)]);
  if (!c || !r) throw new Error("Corpus pack not installed.");
  const dec = new TextDecoder();
  const corpus = JSON.parse(dec.decode(c));
  const runtime = JSON.parse(dec.decode(r));
  let embeddings = null, repair = false;
  const [eb, em] = await Promise.all([getLocal(FILES.emb), getLocal(FILES.embMeta)]);
  if (eb && em) {
    let meta = null; try { meta = JSON.parse(dec.decode(em)); } catch {}
    // Vectors that do not match their description are set aside, never read: the corpus opens with
    // keyword retrieval, and the caller downloads them again (repair).
    if (!meta || !embShapeOk(meta) || (meta.corpus_hash === runtime.pack.corpus_hash && eb.byteLength !== embBytes(meta))) {
      console.warn(`[corpus] vectors set aside: ${eb.byteLength} bytes, ${meta ? embBytes(meta) : "no"} described`);
      await delLocal(FILES.emb).catch(() => {}); await delLocal(FILES.embMeta).catch(() => {});
      repair = true;
    } else if (meta.corpus_hash === runtime.pack.corpus_hash && meta.count === corpus.chunks.length) {
      const buf = eb.buffer.slice(eb.byteOffset, eb.byteOffset + eb.byteLength);
      embeddings = {
        meta,
        q: new Int8Array(buf, 0, meta.count * meta.dims),
        scales: new Float32Array(buf, meta.scales_offset, meta.count),
      };
    }
  }
  return { corpus, runtime, embeddings, repair };
}

/** Ask the origin whether a newer pack exists. Never downloads it. */
export async function checkForUpdate() {
  const pack = await kv.get("pack");
  const res = await fetch(new URL(FILES.runtime, BASE), { cache: "no-store" });
  if (!res.ok) throw new Error("Could not reach the corpus origin.");
  const remote = (await res.json()).pack;
  return { current: pack, remote, newer: !pack || remote.corpus_hash !== pack.corpus_hash };
}

export async function remove() {
  if (hasCache()) { await caches.delete(CACHE); await caches.delete(OLD_CACHE); }
  for (const f of Object.values(FILES)) await blobs.del("corpus/" + f);
  await kv.del("pack");
}

const mb = n => (n / 1e6).toFixed(1) + " MB";
