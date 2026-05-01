/**
 * Shared QR / deep-link payload: v1 JSON and optional `https://…?p=<base64url(json)>`
 * (query survives Netlify → tunnel redirects; `#p=` is still accepted for older QRs).
 */

/** @param {unknown} data */
function recordFromV1Json(data) {
  if (!data || typeof data !== "object") return null;
  const o = /** @type {{ v?: unknown; itemId?: unknown; qty?: unknown; notes?: unknown }} */ (data);
  if (o.v !== 1 || typeof o.itemId !== "string") return null;
  const itemId = o.itemId.trim();
  if (!itemId) return null;
  const qty = Number.isFinite(Number(o.qty)) ? Math.max(1, Math.floor(Number(o.qty))) : 1;
  const notes = typeof o.notes === "string" ? o.notes.trim() : "";
  const parts = [];
  if (qty > 1) parts.push(`×${qty}`);
  if (notes) parts.push(notes);
  return { itemId, spec: parts.join(" · ") };
}

/**
 * @param {string} jsonStr
 * @returns {{ itemId: string, spec: string } | null}
 */
export function parseJsonPayloadString(jsonStr) {
  try {
    return recordFromV1Json(JSON.parse(jsonStr));
  } catch {
    return null;
  }
}

function utf8ToBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin);
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function base64UrlToUtf8(b64url) {
  let s = String(b64url).replace(/-/g, "+").replace(/_/g, "/");
  const pad = s.length % 4;
  if (pad) s += "=".repeat(4 - pad);
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * Decode `#p=…` from the current page hash (camera app opens this URL).
 * @param {string} hash e.g. `#p=eyJ2IjoxfQ`
 * @returns {{ itemId: string, spec: string } | null}
 */
/** @param {string} b64url payload only (no `#p=` / `p=` prefix) */
function extractFromBase64Payload(b64url) {
  if (!b64url || typeof b64url !== "string") return null;
  try {
    return parseJsonPayloadString(base64UrlToUtf8(b64url.trim()));
  } catch {
    return null;
  }
}

export function extractFromLocationHash(hash) {
  if (!hash || typeof hash !== "string") return null;
  const h = hash.startsWith("#") ? hash : `#${hash}`;
  if (!h.startsWith("#p=")) return null;
  return extractFromBase64Payload(h.slice(3));
}

/** Decode `?p=…` (same base64url JSON as `#p=`). */
export function extractFromSearchParamP(search) {
  if (!search || typeof search !== "string") return null;
  const q = search.startsWith("?") ? search.slice(1) : search;
  const p = new URLSearchParams(q).get("p");
  if (!p) return null;
  return extractFromBase64Payload(p);
}

/**
 * Scanner / deep-link: raw JSON, `https://…#p=…`, or plain text → itemId.
 * @param {string} raw
 * @returns {{ itemId: string, spec: string } | null}
 */
export function parseScanPayload(raw) {
  const t = String(raw || "").trim();
  if (!t) return null;

  if (t.startsWith("{")) {
    const j = parseJsonPayloadString(t);
    if (j) return j;
  }

  if (/^https?:\/\//iu.test(t)) {
    try {
      const u = new URL(t);
      const fromQuery = extractFromSearchParamP(u.search);
      if (fromQuery) return fromQuery;
      const fromHash = extractFromLocationHash(u.hash);
      if (fromHash) return fromHash;
    } catch {
      /* ignore */
    }
  }

  return { itemId: t, spec: "" };
}

/**
 * QR text for labels: full HTTPS URL so the system camera opens the browser with payload in **query** `?p=`
 * (survives a 302 from a short static host to the real tunnel). Older links may still use `#p=`.
 * @param {string} baseUrl e.g. `https://s.example.com` (no trailing slash required)
 * @param {{ v: number, itemId: string, qty?: number, notes?: string }} obj
 * @returns {string | null}
 */
export function buildDeepLinkQrText(baseUrl, obj) {
  const base = String(baseUrl || "").trim().replace(/\/+$/u, "");
  if (!base) return null;
  const json = JSON.stringify(obj);
  const p = utf8ToBase64Url(json);
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}p=${p}`;
}
