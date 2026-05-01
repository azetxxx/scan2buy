import QRCode from "https://cdn.jsdelivr.net/npm/qrcode@1.5.3/+esm";
import { getEffectiveBridgeBase } from "../bridge-config.mjs";
import { buildDeepLinkQrText } from "../link-payload.js";

const form = document.getElementById("form");
const itemIdEl = document.getElementById("itemId");
const qtyEl = document.getElementById("qty");
const notesEl = document.getElementById("notes");
const toast = document.getElementById("toast");
const canvas = document.getElementById("qrCanvas");
const labelPreview = document.getElementById("labelPreview");
const btnExportJpeg = document.getElementById("btnExportJpeg");

const STORAGE_API_KEY = "scan2buy.apiKey";
const STORAGE_QR_BASE = "scan2buy.qrBaseUrl";

/** Printed QR / camera URL bar: Netlify redirect host (not the trycloudflare host). */
const STABLE_QR_REDIRECT_ORIGIN = "https://s.az-studio.pro";

/** Pixels per mm for export (30×40 mm label bitmap) */
const PX_PER_MM = 14;
const LABEL_W_MM = 30;
const LABEL_H_MM = 40;
const LABEL_PX_W = Math.round(LABEL_W_MM * PX_PER_MM);
const LABEL_PX_H = Math.round(LABEL_H_MM * PX_PER_MM);

/** Printable art vs full sticker (1 = edge-to-edge). 0.8 leaves ~10% quiet border each side for printer grip / bleed. */
const LABEL_CONTENT_SCALE = 0.8;

/** Bitmap size for the QR module buffer (was 512; slightly smaller keeps labels lighter). */
const QR_BITMAP_PX = Math.round(512 * 0.8);

function showToast(msg) {
  toast.textContent = msg || "";
}

/** qrcode sets inline width/height to the bitmap size — that breaks responsive preview (clips as “broken” QR). */
function clearCanvasInlineDisplaySize(el) {
  el.style.removeProperty("width");
  el.style.removeProperty("height");
}

function buildPayloadObject() {
  const itemId = itemIdEl.value.trim();
  const qty = Math.max(1, Math.floor(Number(qtyEl.value) || 1));
  const notes = notesEl.value.trim();
  const o = { v: 1, itemId };
  if (qty > 1) o.qty = qty;
  if (notes) o.notes = notes;
  return o;
}

function buildPayloadString() {
  return JSON.stringify(buildPayloadObject());
}

/** Real browser origin (tunnel, localhost) — for `fetch` to `/api/shorten` only, never the Netlify redirect host. */
function resolveBridgeFetchOrigin() {
  if (typeof location !== "undefined" && (location.protocol === "https:" || location.protocol === "http:")) {
    return location.origin.replace(/\/+$/u, "");
  }
  return "";
}

/**
 * Host encoded in label QR / shown in the camera URL bar: ⚙ **QR / link base**, or if you opened Labels via
 * `s…→` trycloudflare redirect, **`location.origin` is the tunnel** — use the stable Netlify host automatically.
 */
function resolveQrPrintBaseUrl() {
  const custom = (localStorage.getItem(STORAGE_QR_BASE) || "").trim().replace(/\/+$/u, "");
  if (custom) return custom;
  if (typeof location !== "undefined" && /\.trycloudflare\.com$/iu.test(location.hostname)) {
    return STABLE_QR_REDIRECT_ORIGIN;
  }
  return resolveBridgeFetchOrigin();
}

/** Stable host for rewriting bridge `shortUrl` (same logic as `resolveQrPrintBaseUrl`, without falling back to tunnel). */
function stableQrRewriteOrigin() {
  const custom = (localStorage.getItem(STORAGE_QR_BASE) || "").trim().replace(/\/+$/u, "");
  if (custom) return custom;
  if (typeof location !== "undefined" && /\.trycloudflare\.com$/iu.test(location.hostname)) {
    return STABLE_QR_REDIRECT_ORIGIN;
  }
  return "";
}

/** Rewrite printed QR host (e.g. bridge `/s/…` URL) to the stable redirect origin when applicable. */
function rewriteQrHostToStaticBase(url) {
  const staticBase = stableQrRewriteOrigin();
  if (!staticBase || !url) return url;
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return url;
    const baseStr = /^https?:\/\//iu.test(staticBase) ? staticBase : `https://${staticBase}`;
    const origin = new URL(baseStr).origin;
    return `${origin}${u.pathname}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

/** If API key exists (Scanner ⚙), try `…/api/shorten` on saved bridge then on this page’s origin (same host as Labels when using one tunnel to :8788). */
async function maybeShortenQrLink(longUrl) {
  if (!longUrl) return longUrl;
  const key = (localStorage.getItem(STORAGE_API_KEY) || "").trim();
  if (!key) return longUrl;

  const effective = getEffectiveBridgeBase();
  const fetchOrigin = resolveBridgeFetchOrigin();
  /** @type {string[]} */
  const bases = [];
  const pushBase = (b) => {
    const x = String(b || "").trim().replace(/\/+$/u, "");
    if (x && !bases.includes(x)) bases.push(x);
  };
  pushBase(effective);
  pushBase(fetchOrigin);
  if (!bases.length) return longUrl;

  let lastStatus = 0;
  let sawNetworkError = false;

  for (const base of bases) {
    try {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 12_000);
      const res = await fetch(`${base}/api/shorten`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Api-Key": key },
        body: JSON.stringify({ target: longUrl }),
        signal: ctrl.signal,
      });
      window.clearTimeout(t);
      lastStatus = res.status;
      if (!res.ok) continue;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("json")) continue;
      const j = await res.json();
      if (j.shortUrl && typeof j.shortUrl === "string") {
        const s = j.shortUrl.trim();
        if (s) return s;
      }
    } catch {
      sawNetworkError = true;
    }
  }

  const hint404 =
    "Short link: open Labels from the same bridge (trycloudflare to port 8788) so the app can reach /api/shorten. If you use a separate static site for Labels, set Service URL in Scanner ⚙. See README.";
  const msg =
    lastStatus === 401
      ? "Short link: wrong API key in Scanner ⚙."
      : lastStatus === 404
        ? hint404
        : sawNetworkError
          ? "Short link: could not reach the bridge. Check it is running and the ⚙ URL is correct."
          : "Short link unavailable. Use the bridge base URL (port 8788) in ⚙ or open this page from that same host.";
  showToast(msg);
  window.setTimeout(() => showToast(""), 10_000);
  return longUrl;
}

/** QR string: short bridge link if possible, else long `?p=…` link, else raw JSON; host rewritten to QR / link base when set (stable `s…/path` on labels). */
async function buildQrEncodeStringAsync() {
  const obj = buildPayloadObject();
  const longLink = buildDeepLinkQrText(resolveQrPrintBaseUrl(), obj);
  if (!longLink) return buildPayloadString();
  const afterShorten = (await maybeShortenQrLink(longLink)) || longLink;
  return rewriteQrHostToStaticBase(afterShorten);
}

function specPreviewForLabel(qty, notes) {
  const parts = [];
  if (qty > 1) parts.push(`×${qty}`);
  if (notes) parts.push(notes);
  return parts.join(" · ");
}

function humanSubtitle(obj) {
  const qty = obj.qty ?? 1;
  return specPreviewForLabel(qty, obj.notes || "");
}

/** @param {CanvasRenderingContext2D} ctx */
function wrapLines(ctx, text, maxWidth) {
  const t = String(text || "").trim();
  if (!t) return [""];
  const words = t.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      if (ctx.measureText(w).width > maxWidth) {
        let rest = w;
        while (rest.length) {
          let lo = 1;
          let hi = rest.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (ctx.measureText(rest.slice(0, mid)).width <= maxWidth) lo = mid;
            else hi = mid - 1;
          }
          if (lo < 1) lo = 1;
          lines.push(rest.slice(0, lo));
          rest = rest.slice(lo);
        }
        line = "";
      } else {
        line = w;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Portrait label 30×40 mm at PX_PER_MM — flat white + QR + text (no card frame / stroke).
 * @param {HTMLCanvasElement} qrSource
 * @param {{ itemId: string, qty?: number, notes?: string }} obj
 */
function drawPortraitLabel(qrSource, obj) {
  const c = document.createElement("canvas");
  c.width = LABEL_PX_W;
  c.height = LABEL_PX_H;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas unsupported");

  const pad = Math.round(1.1 * PX_PER_MM);

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, LABEL_PX_W, LABEL_PX_H);

  const cx = LABEL_PX_W / 2;
  const cy = LABEL_PX_H / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(LABEL_CONTENT_SCALE, LABEL_CONTENT_SCALE);
  ctx.translate(-cx, -cy);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, LABEL_PX_W, LABEL_PX_H);

  const innerTop = pad;
  const bottomReserve = Math.round(11.5 * PX_PER_MM);
  const qrMax = Math.min(LABEL_PX_W - pad * 2, LABEL_PX_H - innerTop - bottomReserve);
  const qrDraw = Math.floor(qrMax);
  const qrX = (LABEL_PX_W - qrDraw) / 2;
  const qrY = innerTop;

  ctx.drawImage(qrSource, 0, 0, qrSource.width, qrSource.height, qrX, qrY, qrDraw, qrDraw);

  const textPad = Math.round(1 * PX_PER_MM);
  const maxW = LABEL_PX_W - textPad * 2;
  let textY = qrY + qrDraw + Math.round(0.65 * PX_PER_MM);

  const titlePx = Math.round(2.35 * PX_PER_MM);
  ctx.fillStyle = "#0f172a";
  ctx.font = `700 ${titlePx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  const titleLines = wrapLines(ctx, obj.itemId, maxW);
  const titleLh = Math.round(titlePx * 1.18);
  for (const ln of titleLines) {
    if (textY > LABEL_PX_H - bottomReserve * 0.35) break;
    ctx.fillText(ln, LABEL_PX_W / 2, textY);
    textY += titleLh;
  }

  const sub = humanSubtitle(obj);
  if (sub) {
    const subPx = Math.round(1.75 * PX_PER_MM);
    ctx.fillStyle = "#475569";
    ctx.font = `500 ${subPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const subLines = wrapLines(ctx, sub, maxW);
    const subLh = Math.round(subPx * 1.22);
    for (const ln of subLines) {
      if (textY > LABEL_PX_H - pad * 1.2) break;
      ctx.fillText(ln, LABEL_PX_W / 2, textY);
      textY += subLh;
    }
  }

  ctx.restore();

  return c;
}

/** Rotate 90° CCW (“left”): landscape image 40×30 mm equivalent pixels. */
function rotateLeftToLandscape(portrait) {
  const w = portrait.width;
  const h = portrait.height;
  const out = document.createElement("canvas");
  out.width = h;
  out.height = w;
  const o = out.getContext("2d");
  if (!o) throw new Error("Canvas unsupported");
  o.fillStyle = "#ffffff";
  o.fillRect(0, 0, out.width, out.height);
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.translate(0, w);
  o.rotate(-Math.PI / 2);
  o.drawImage(portrait, 0, 0);
  o.setTransform(1, 0, 0, 1, 0, 0);
  return out;
}

function safeFilenamePart(name) {
  const s = name
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9\-_.\u00C0-\u024F\u1E00-\u1EFF]/g, "")
    .slice(0, 40);
  return s || "label";
}

function clearCompositePreview() {
  labelPreview.hidden = true;
  labelPreview.alt = "";
  labelPreview.removeAttribute("src");
}

/** Encode QR on buffer canvas, composite 30×40 label, refresh preview image. Returns portrait canvas for export. */
async function syncQrAndComposite(obj) {
  const qrText = await buildQrEncodeStringAsync();
  await QRCode.toCanvas(canvas, qrText, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: QR_BITMAP_PX,
    color: { dark: "#0f172a", light: "#ffffff" },
  });
  clearCanvasInlineDisplaySize(canvas);
  const portrait = drawPortraitLabel(canvas, obj);
  labelPreview.src = portrait.toDataURL("image/png");
  labelPreview.alt = `Label preview: ${obj.itemId}`;
  labelPreview.hidden = false;
  return portrait;
}

async function renderQr() {
  const obj = buildPayloadObject();
  if (!obj.itemId) {
    showToast("");
    clearCompositePreview();
    const ctx = canvas.getContext("2d");
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return;
  }
  showToast("");
  await syncQrAndComposite(obj);
}

async function exportRotatedJpeg() {
  const obj = buildPayloadObject();
  if (!obj.itemId) {
    showToast("Add an item name first.");
    return;
  }

  const portrait = await syncQrAndComposite(obj);
  const landscape = rotateLeftToLandscape(portrait);
  const dataUrl = landscape.toDataURL("image/jpeg", 0.93);

  const filename = `scan2buy-${safeFilenamePart(obj.itemId)}.jpg`;
  const blob = await (await fetch(dataUrl)).blob();
  const url = URL.createObjectURL(blob);

  const opened = window.open(url, "_blank", "noopener,noreferrer");
  const blocked = !opened || opened.closed;

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();

  if (blocked) {
    showToast("Saved — open from Downloads if no tab appeared.");
  } else {
    showToast("Saved — check new tab / Downloads.");
  }

  window.setTimeout(() => URL.revokeObjectURL(url), 180_000);
}

function debounce(fn, ms) {
  let t = 0;
  return () => {
    window.clearTimeout(t);
    t = window.setTimeout(() => fn(), ms);
  };
}

const schedulePreview = debounce(() => {
  void renderQr().catch((err) => {
    showToast(String(err?.message || err));
  });
}, 120);

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void renderQr().catch((err) => {
    showToast(String(err?.message || err));
  });
});

for (const el of [itemIdEl, qtyEl, notesEl]) {
  el.addEventListener("input", schedulePreview);
}

btnExportJpeg.addEventListener("click", (e) => {
  e.preventDefault();
  void exportRotatedJpeg().catch((err) => {
    showToast(String(err?.message || err));
  });
});

void renderQr().catch(() => {});
