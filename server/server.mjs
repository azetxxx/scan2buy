import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** Serve the Scan2Buy `web/` tree from the bridge so one tunnel (this port) can host UI + API + short links. */
const WEB_ROOT = path.resolve(__dirname, "..", "web");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

const require = createRequire(import.meta.url);
const BringMod = require("bring-shopping");
const BringCtor = BringMod.default ?? BringMod;

const API_KEY = process.env.SCAN2BUY_API_KEY?.trim();
const PORT = Number(process.env.PORT || 8788);

if (!API_KEY) {
  console.error("Missing SCAN2BUY_API_KEY in environment");
  process.exit(1);
}

/** @type {InstanceType<typeof BringCtor> | null} */
let bringClient = null;
let listUuidCache = null;

/** Short links: slug → target URL (persisted under `server/data/` by default). */
const SHORT_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_SHORT_LINKS = 50_000;
const MAX_TARGET_LEN = 8192;
const SHORT_STORE_FILE = process.env.SCAN2BUY_SHORT_STORE?.trim()
  ? path.resolve(process.env.SCAN2BUY_SHORT_STORE.trim())
  : path.join(__dirname, "data", "short-links.json");

/** @type {Map<string, { target: string, exp: number }>} */
const shortMap = new Map();

/** @type {ReturnType<typeof setTimeout> | null} */
let persistShortTimer = null;

function purgeExpiredShorts() {
  const now = Date.now();
  for (const [k, v] of shortMap) {
    if (v.exp < now) shortMap.delete(k);
  }
}

function schedulePersistShortMap() {
  if (persistShortTimer) clearTimeout(persistShortTimer);
  persistShortTimer = setTimeout(() => {
    persistShortTimer = null;
    void persistShortMapToDisk();
  }, 400);
}

async function loadShortMapFromDisk() {
  try {
    const raw = await fs.readFile(SHORT_STORE_FILE, "utf8");
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    const now = Date.now();
    let n = 0;
    for (const [slug, row] of Object.entries(obj)) {
      if (typeof slug !== "string" || slug.length > 64 || !/^[A-Za-z0-9_-]+$/u.test(slug)) continue;
      if (!row || typeof row !== "object") continue;
      const target = typeof row.target === "string" ? row.target.slice(0, MAX_TARGET_LEN) : "";
      const exp = Number(row.exp);
      if (!target || !Number.isFinite(exp) || exp < now) continue;
      shortMap.set(slug, { target, exp });
      n += 1;
    }
    if (n) console.info(`[scan2buy] loaded ${n} short link(s) from ${SHORT_STORE_FILE}`);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT") return;
    console.warn("[scan2buy] short link store load failed:", e?.message || e);
  }
}

async function persistShortMapToDisk() {
  purgeExpiredShorts();
  try {
    await fs.mkdir(path.dirname(SHORT_STORE_FILE), { recursive: true });
    const obj = Object.fromEntries(shortMap);
    const tmp = `${SHORT_STORE_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(obj), "utf8");
    await fs.rename(tmp, SHORT_STORE_FILE);
  } catch (e) {
    console.warn("[scan2buy] short link store save failed:", e?.message || e);
  }
}

function rememberShort(slug, target) {
  purgeExpiredShorts();
  while (shortMap.size >= MAX_SHORT_LINKS) {
    const first = shortMap.keys().next().value;
    if (first === undefined) break;
    shortMap.delete(first);
  }
  shortMap.set(slug, { target, exp: Date.now() + SHORT_TTL_MS });
  schedulePersistShortMap();
}

function publicBridgeBaseUrl(req) {
  const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.headers.host || `127.0.0.1:${PORT}`;
  const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || "http";
  return `${proto}://${host}`.replace(/\/+$/u, "");
}

function corsHeaders(req) {
  const origin = req.headers.origin || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Api-Key",
    Vary: "Origin",
  };
}

function sendJson(req, res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    ...corsHeaders(req),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function getBring() {
  if (bringClient) return bringClient;
  const mail = process.env.BRING_EMAIL?.trim();
  const password = process.env.BRING_PASSWORD?.trim();
  if (!mail || !password) {
    throw new Error("Set BRING_EMAIL and BRING_PASSWORD");
  }
  const bring = new BringCtor({ mail, password });
  await bring.login();
  bringClient = bring;
  return bringClient;
}

function normalizeLists(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.lists)) return payload.lists;
  if (Array.isArray(payload?.data?.lists)) return payload.data.lists;
  return [];
}

async function resolveListUuid(bring) {
  if (listUuidCache) return listUuidCache;
  const configured = process.env.BRING_LIST_UUID?.trim();
  if (configured) {
    listUuidCache = configured;
    return listUuidCache;
  }
  const lists = normalizeLists(await bring.loadLists());
  if (!lists.length) {
    throw new Error("No shopping lists returned for this Bring account");
  }
  console.info("[scan2buy] Available Bring lists:");
  for (const L of lists) {
    const uuid = L.listUuid ?? L.uuid ?? L.id;
    const name = L.name ?? L.listName ?? "(unnamed)";
    console.info(`  - ${name}: ${uuid}`);
  }
  const first = lists[0];
  listUuidCache = first.listUuid ?? first.uuid ?? first.id;
  if (!listUuidCache) {
    throw new Error("Could not read listUuid from Bring response");
  }
  console.warn("[scan2buy] Using the first list. Set BRING_LIST_UUID in .env to pin one list.");
  return listUuidCache;
}

function resolveSpec(body) {
  if (typeof body.spec === "string" && body.spec.trim()) {
    return body.spec.trim();
  }
  const qty = Number.isFinite(Number(body.qty)) ? Math.max(1, Math.floor(Number(body.qty))) : 1;
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const parts = [];
  if (qty > 1) parts.push(`×${qty}`);
  if (notes) parts.push(notes);
  return parts.join(" · ");
}

async function handleAdd(bodyText) {
  let body;
  try {
    body = JSON.parse(bodyText || "{}");
  } catch {
    throw new Error("Invalid JSON body");
  }
  const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
  if (!itemId) {
    throw new Error("itemId is required");
  }
  const spec = resolveSpec(body);
  const bring = await getBring();
  const listUuid = await resolveListUuid(bring);
  await bring.saveItem(listUuid, itemId, spec);
  return { ok: true, itemId, spec };
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {URL} url
 */
async function tryServeWebStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes("\0") || rel.includes("..")) return false;
  if (!rel.startsWith("/")) return false;
  if (rel === "/") rel = "/index.html";
  let abs = path.resolve(WEB_ROOT, "." + rel);
  if (!abs.startsWith(WEB_ROOT)) return false;
  try {
    let st = await fs.stat(abs);
    if (st.isDirectory()) {
      abs = path.join(abs, "index.html");
      st = await fs.stat(abs);
    }
    if (!st.isFile()) return false;
    const ext = path.extname(abs).toLowerCase();
    const body = await fs.readFile(abs);
    const type = MIME[ext] || "application/octet-stream";
    if (req.method === "HEAD") {
      res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-store" });
      res.end();
    } else {
      res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-store" });
      res.end(body);
    }
    return true;
  } catch {
    return false;
  }
}

/** Decode `?p=` / `#p=` target URL into Bring preview fields (same rules as web/link-payload). */
function decodePayloadFromP(b64url) {
  let s = String(b64url).trim().replace(/-/g, "+").replace(/_/g, "/");
  const pad = s.length % 4;
  if (pad) s += "=".repeat(4 - pad);
  const json = Buffer.from(s, "base64").toString("utf8");
  const data = JSON.parse(json);
  if (data?.v !== 1 || typeof data.itemId !== "string") {
    throw new Error("bad payload");
  }
  const itemId = data.itemId.trim();
  if (!itemId) throw new Error("empty itemId");
  const qty = Number.isFinite(Number(data.qty)) ? Math.max(1, Math.floor(Number(data.qty))) : 1;
  const notes = typeof data.notes === "string" ? data.notes.trim() : "";
  const parts = [];
  if (qty > 1) parts.push(`×${qty}`);
  if (notes) parts.push(notes);
  return { itemId, spec: parts.join(" · ") };
}

function decodePayloadFromTargetUrl(targetUrlStr) {
  let tu;
  try {
    tu = new URL(targetUrlStr);
  } catch {
    throw new Error("invalid stored target URL");
  }
  const p = tu.searchParams.get("p");
  if (p) return decodePayloadFromP(p);
  if (tu.hash.startsWith("#p=")) return decodePayloadFromP(tu.hash.slice(3));
  throw new Error("stored target has no ?p= or #p= payload");
}

/** POST body `{ "url": "https://…/s/slug" }` — for in-app scanner (cannot follow HTTP redirects to read payload). */
async function handleResolveScan(bodyText) {
  let body;
  try {
    body = JSON.parse(bodyText || "{}");
  } catch {
    throw new Error("Invalid JSON body");
  }
  const inputUrl = typeof body.url === "string" ? body.url.trim() : "";
  if (!inputUrl) throw new Error("url required");
  let pu;
  try {
    pu = new URL(inputUrl);
  } catch {
    throw new Error("invalid url");
  }
  const m = pu.pathname.match(/^\/s\/([^/]+)\/?$/u);
  if (!m) throw new Error("not a /s/ short link");
  const slug = m[1];
  if (slug.length > 64 || !/^[A-Za-z0-9_-]+$/u.test(slug)) {
    throw new Error("bad slug");
  }
  purgeExpiredShorts();
  const row = shortMap.get(slug);
  if (!row || row.exp < Date.now()) {
    throw new Error("unknown or expired short link");
  }
  return decodePayloadFromTargetUrl(row.target);
}

async function handleShorten(req, bodyText) {
  let body;
  try {
    body = JSON.parse(bodyText || "{}");
  } catch {
    throw new Error("Invalid JSON body");
  }
  const target = typeof body.target === "string" ? body.target.trim() : "";
  if (!target || target.length > MAX_TARGET_LEN) {
    throw new Error(`target required (max ${MAX_TARGET_LEN} chars)`);
  }
  let u;
  try {
    u = new URL(target);
  } catch {
    throw new Error("invalid target URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("target must be http(s)");
  }

  let slug = "";
  for (let i = 0; i < 12; i++) {
    const candidate = crypto.randomBytes(6).toString("base64url").replace(/=+$/u, "");
    if (candidate.length < 6) continue;
    if (!shortMap.has(candidate)) {
      slug = candidate;
      break;
    }
  }
  if (!slug) throw new Error("could not allocate slug");
  rememberShort(slug, target);
  const shortUrl = `${publicBridgeBaseUrl(req)}/s/${slug}`;
  return { shortUrl, slug };
}

const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { ...corsHeaders(req), "Content-Type": "text/plain; charset=utf-8" });
      res.end("ok");
      return;
    }

    const shortMatch = url.pathname.match(/^\/s\/([^/]+)$/u);
    if (shortMatch && (req.method === "GET" || req.method === "HEAD")) {
      purgeExpiredShorts();
      const slug = shortMatch[1];
      if (slug.length > 64 || !/^[A-Za-z0-9_-]+$/u.test(slug)) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("bad slug");
        return;
      }
      const row = shortMap.get(slug);
      if (!row || row.exp < Date.now()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("gone");
        return;
      }
      res.writeHead(302, {
        Location: row.target,
        "Cache-Control": "no-store",
      });
      res.end();
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/shorten") {
      const key = req.headers["x-api-key"];
      if (key !== API_KEY) {
        sendJson(req, res, 401, { error: "unauthorized" });
        return;
      }
      try {
        const raw = await readBody(req);
        const out = await handleShorten(req, raw);
        sendJson(req, res, 200, out);
      } catch (e) {
        sendJson(req, res, 400, { error: String(e?.message || e) });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/resolve-scan") {
      const key = req.headers["x-api-key"];
      if (key !== API_KEY) {
        sendJson(req, res, 401, { error: "unauthorized" });
        return;
      }
      try {
        const raw = await readBody(req);
        const out = await handleResolveScan(raw);
        sendJson(req, res, 200, out);
      } catch (e) {
        sendJson(req, res, 400, { error: String(e?.message || e) });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/add") {
      const key = req.headers["x-api-key"];
      if (key !== API_KEY) {
        sendJson(req, res, 401, { error: "unauthorized" });
        return;
      }
      try {
        const raw = await readBody(req);
        const out = await handleAdd(raw);
        sendJson(req, res, 200, out);
      } catch (e) {
        sendJson(req, res, 400, { error: String(e?.message || e) });
      }
      return;
    }

    if (await tryServeWebStatic(req, res, url)) {
      return;
    }

    sendJson(req, res, 404, { error: "not_found" });
  });

async function start() {
  await loadShortMapFromDisk();
  server.on("error", (err) => {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "EADDRINUSE") {
      console.error(
        `[scan2buy] port ${PORT} is already in use — another bridge is running, or stop it with: kill $(lsof -t -iTCP:${PORT} -sTCP:LISTEN)`,
      );
      console.error(`[scan2buy] or set a different PORT in .env`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
  server.listen(PORT, "0.0.0.0", () => {
    console.info(
      `[scan2buy] bridge + static web at http://127.0.0.1:${PORT} (GET /, /qr-generator/, … + /health, POST /api/add, POST /api/shorten, POST /api/resolve-scan, GET /s/:id)`,
    );
    console.info(`[scan2buy] short link store: ${SHORT_STORE_FILE}`);
  });
}

async function flushShortStoreAndExit(code) {
  if (persistShortTimer) {
    clearTimeout(persistShortTimer);
    persistShortTimer = null;
  }
  await persistShortMapToDisk();
  process.exit(code);
}

process.once("SIGINT", () => {
  void flushShortStoreAndExit(0);
});
process.once("SIGTERM", () => {
  void flushShortStoreAndExit(0);
});

start().catch((e) => {
  console.error(e);
  process.exit(1);
});
