// hosts.js — the services Lodestone rents a model from under the practitioner's own key (November 29, 2026).
//
// December 17, 2026: AllModels first. Lodestone is Lodestone, faithful to its doctrine on the themes an
// unmodified model refuses or softens, only on an abliterated model; DeepSeek V4.1 Flash 1214, abliterated,
// is the default. OpenRouter stays for closed and unmodified models, web search and Grok's voices, marked
// not recommended for Lodestone. What follows is the November text.
//
// OpenRouter is the first: the unmodified models, fastest on the hosts it pins, with
// web search ("Look this up") and Grok's voices. AllModels is the second: abliterated
// open weights, tested against the doctrine on November 29, 2026, every request with
// provider.zdr so no host that keeps the conversation is used (it fails closed when
// none is left), and its faster hosts asked for first (Hopper, then Heabsy; its
// default, Refuseless, answered at a third of the speed).
// One key slot serves both (secret "openrouter", the name kept so a
// synced key still travels); the key says which service it belongs to. The same
// table is in desktop/src/remote.js.

export const HOSTS = {
  allmodels: {
    name: "AllModels", where: "allmodels.io", base: "https://api.allmodels.io/oai",
    models: "https://api.allmodels.io/or/models", keysUrl: "https://dash.allmodels.io/api-keys", keyHint: "sk_live_…",
    privacy: { zdr: true }, order: ["hopper", "heabsy"], search: false, voice: false,
  },
  openrouter: {
    name: "OpenRouter", where: "openrouter.ai", base: "https://openrouter.ai/api/v1",
    models: "https://openrouter.ai/api/v1/models", keysUrl: "https://openrouter.ai/settings/keys", keyHint: "sk-or-…",
    privacy: { data_collection: "deny" }, search: true, voice: true,
  },
};
export const DEFAULT_HOST = "allmodels";

/** Which service a key belongs to: OpenRouter's begin sk-or-, AllModels' sk_live_ or sk_test_; a key of another shape is taken as OpenRouter's. */
export function hostOfKey(key) {
  const k = String(key || "").trim();
  if (!k) return DEFAULT_HOST;
  if (/^sk_(live|test)_/.test(k)) return "allmodels";
  return "openrouter";
}
/** A key whole enough to test as soon as it is pasted. */
export const keyLooksWhole = key => /^sk-or-[A-Za-z0-9_-]{20,}$|^sk_(live|test)_[A-Za-z0-9]{20,}$/.test(String(key || "").trim());

// The same model under each service: the unmodified release on OpenRouter, its
// abliteration on AllModels. A saved choice follows the key to its service.
const ABLITERATED = {
  "deepseek/deepseek-v4.1-flash-1017": "deepseek/deepseek-v4.1-flash-1214-abliterated",
  "deepseek/deepseek-v4.1-flash": "deepseek/deepseek-v4.1-flash-1214-abliterated",
  "z-ai/glm-5.3-flash": "z-ai/glm-5.3-flash-abliterated",
};
const UNMODIFIED = { "deepseek/deepseek-v4.1-flash-1214-abliterated": "deepseek/deepseek-v4.1-flash-1017", "deepseek/deepseek-v4.1-flash-abliterated": "deepseek/deepseek-v4.1-flash-1017", "z-ai/glm-5.3-flash-abliterated": "z-ai/glm-5.3-flash" };
/** `id` as `host` serves it; "" where that service has no such model (the caller then takes its default). */
export function modelOn(host, id) {
  id = String(id || "").trim();
  if (!id) return "";
  if (host === "allmodels") return ABLITERATED[id] || (/-(abliterated|ultrafast)(:\w+)?$/.test(id) ? id : "");
  return UNMODIFIED[id] || id;
}
