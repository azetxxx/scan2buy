import { extractFromLocationHash, extractFromSearchParamP, parseScanPayload } from "./link-payload.js";
import {
  getEffectiveBridgeBase,
  isImplicitBridgeBase,
  STORAGE_KEY,
  STORAGE_QR_BASE,
  STORAGE_URL,
} from "./bridge-config.mjs";

const els = {
  bridgeUrl: document.getElementById("bridgeUrl"),
  bridgeUrlHelp: document.getElementById("bridgeUrlHelp"),
  qrBaseUrl: document.getElementById("qrBaseUrl"),
  apiKey: document.getElementById("apiKey"),
  saveSettings: document.getElementById("saveSettings"),
  toggleSettings: document.getElementById("toggleSettings"),
  settingsDialog: document.getElementById("settingsDialog"),
  closeSettings: document.getElementById("closeSettings"),
  confirmDialog: document.getElementById("confirmDialog"),
  reader: document.getElementById("reader"),
  pvName: document.getElementById("pvName"),
  pvSpec: document.getElementById("pvSpec"),
  sendBring: document.getElementById("sendBring"),
  discardPreview: document.getElementById("discardPreview"),
  sendStatus: document.getElementById("sendStatus"),
  bridgePill: document.getElementById("bridgePill"),
  cameraPill: document.getElementById("cameraPill"),
  recheckBridge: document.getElementById("recheckBridge"),
  globalStatus: document.getElementById("globalStatus"),
};

/** @type {InstanceType<typeof globalThis.Html5Qrcode> | null} */
let scanner = null;
let scanning = false;

/** @type {{ itemId: string, spec: string } | null} */
let pending = null;

/** @type {ReturnType<typeof setInterval> | null} */
let bridgePollTimer = null;

/** @type {ReturnType<typeof setTimeout> | null} */
let toastAutoClearTimer = null;

/** @type {ReturnType<typeof setTimeout> | null} */
let previewDoneTimer = null;

function clearToastAuto() {
  if (toastAutoClearTimer) {
    clearTimeout(toastAutoClearTimer);
    toastAutoClearTimer = null;
  }
}

function setGlobalStatus(msg) {
  clearToastAuto();
  els.globalStatus.dataset.toastTone = "";
  els.globalStatus.classList.remove("toast--progress", "toast--success", "toast--error");
  els.globalStatus.textContent = msg || "";
}

/**
 * @param {string} msg
 * @param {"progress" | "success" | "error"} tone
 * @param {number} [autoClearMs] clear message and refresh hints after this many ms
 */
function setGlobalStatusTone(msg, tone, autoClearMs) {
  clearToastAuto();
  els.globalStatus.classList.remove("toast--progress", "toast--success", "toast--error");
  els.globalStatus.textContent = msg || "";
  els.globalStatus.dataset.toastTone = tone;
  els.globalStatus.classList.add(`toast--${tone}`);
  if (autoClearMs && autoClearMs > 0) {
    toastAutoClearTimer = setTimeout(() => {
      toastAutoClearTimer = null;
      setGlobalStatus("");
      updateHints();
    }, autoClearMs);
  }
}

function globalStatusHasActiveTone() {
  return Boolean(els.globalStatus.dataset.toastTone);
}

function setPill(el, text, cls, title) {
  el.textContent = text;
  el.className = `pill ${cls}`;
  el.title = title;
}

function updateCameraPill() {
  const secure = typeof window !== "undefined" && window.isSecureContext;
  if (secure) {
    setPill(els.cameraPill, "Cam · OK", "pill-on", "Camera allowed");
  } else {
    setPill(els.cameraPill, "Cam · HTTPS", "pill-warn", "Open this app with https:// for the camera");
  }
}

async function checkBridge() {
  const base = getEffectiveBridgeBase();
  if (!base) {
    setPill(els.bridgePill, "Bring · —", "pill-muted", "Set service URL in settings (or open app from your tunnel)");
    return;
  }
  setPill(els.bridgePill, "Bring · …", "pill-warn", "Checking…");
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`${base}/health`, {
      method: "GET",
      cache: "no-store",
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) {
      throw new Error(String(res.status));
    }
    const text = (await res.text()).trim();
    if (text !== "ok") {
      throw new Error("unexpected");
    }
    setPill(els.bridgePill, "Bring · OK", "pill-on", "Service reachable");
  } catch {
    setPill(els.bridgePill, "Bring · off", "pill-off", "Cannot reach service");
  }
}

function startBridgePolling() {
  if (bridgePollTimer) {
    clearInterval(bridgePollTimer);
    bridgePollTimer = null;
  }
  void checkBridge();
  bridgePollTimer = setInterval(() => {
    void checkBridge();
  }, 12000);
}

function hasBridgeConfig() {
  return Boolean(getEffectiveBridgeBase() && els.apiKey.value.trim());
}

/** Hints only (camera runs on https:// regardless of bridge). */
function updateHints() {
  if (!window.isSecureContext) {
    setGlobalStatus("Use https:// so the camera can start.");
    return;
  }
  if (pending) {
    setGlobalStatus("");
    return;
  }
  if (globalStatusHasActiveTone()) {
    return;
  }
  if (!els.apiKey.value.trim()) {
    setGlobalStatus("Add your secret key in ⚙ to add items to the list.");
    return;
  }
  if (!getEffectiveBridgeBase()) {
    setGlobalStatus("Set the Service URL in ⚙ (needed if this page is on Netlify, not on your tunnel).");
    return;
  }
  setGlobalStatus("");
}

async function ensureCamera() {
  if (!window.isSecureContext) {
    updateHints();
    return;
  }
  if (pending) return;
  if (scanning) return;
  await startScanner();
}

async function startScanner() {
  if (scanning) return;
  if (!window.isSecureContext) {
    updateHints();
    return;
  }

  els.reader.innerHTML = "";
  if (!globalStatusHasActiveTone()) {
    setGlobalStatus("");
  }

  let cameras = [];
  try {
    cameras = await Html5Qrcode.getCameras();
  } catch (e) {
    setGlobalStatus(`Camera: ${e?.message || e}`);
    return;
  }
  const preferredId = pickCameraId(cameras);
  if (!preferredId) {
    setGlobalStatus("No camera found.");
    return;
  }

  /** Avoid `aspectRatio` in getUserMedia — it often triggers NotReadableError / “Could not start video source” on phones. */
  /** Scan frame is always a square (same width & height); size is a fraction of the smaller viewfinder edge so it stays centered. */
  const qrbox = (viewfinderW, viewfinderH) => {
    const vw = Math.max(1, Math.floor(Number(viewfinderW) || 0));
    const vh = Math.max(1, Math.floor(Number(viewfinderH) || 0));
    const m = Math.min(vw, vh);
    const want = Math.floor(m * 0.72);
    const capSide = Math.max(64, m - 16);
    const side = Math.min(want, capSide);
    return { width: side, height: side };
  };
  const config = { fps: 10, qrbox };

  /** @type {(string | { facingMode: string })[]} */
  const cameraCandidates = [];
  cameraCandidates.push(preferredId);
  for (const c of cameras) {
    if (c.id !== preferredId) cameraCandidates.push(c.id);
  }
  cameraCandidates.push({ facingMode: "environment" });

  let decodeLock = false;
  const onOk = (decodedText) => {
    if (decodeLock || !scanning) return;
    decodeLock = true;
    void (async () => {
      let skipHintsAfterDecode = false;
      try {
        const result = await parsePayloadAsync(decodedText);
        if (!result.ok) {
          skipHintsAfterDecode = result.reason === "resolve";
          if (!skipHintsAfterDecode) updateHints();
          return;
        }
        await stopScanner();
        showPreview(result.parsed);
      } finally {
        decodeLock = false;
        if (!skipHintsAfterDecode) updateHints();
      }
    })();
  };

  scanning = true;
  /** @type {unknown} */
  let lastStartErr = null;
  for (let i = 0; i < cameraCandidates.length; i++) {
    const cam = cameraCandidates[i];
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 120));
    }
    els.reader.innerHTML = "";
    scanner = new Html5Qrcode("reader");
    try {
      await scanner.start(cam, config, onOk, () => {});
      lastStartErr = null;
      updateHints();
      return;
    } catch (e) {
      lastStartErr = e;
      try {
        await scanner.stop();
      } catch {
        /* ignore */
      }
      try {
        await scanner.clear();
      } catch {
        /* ignore */
      }
      scanner = null;
    }
  }

  scanning = false;
  setGlobalStatus(`Camera: ${/** @type {{ message?: string }} */ (lastStartErr)?.message || lastStartErr}`);
  updateHints();
}

async function stopScanner() {
  if (!scanner || !scanning) {
    scanning = false;
    updateHints();
    return;
  }
  try {
    await scanner.stop();
    await scanner.clear();
  } catch {
    /* ignore */
  }
  scanner = null;
  scanning = false;
  updateHints();
}

function applySettingsFormState() {
  if (isImplicitBridgeBase()) {
    if (els.bridgeUrl) {
      els.bridgeUrl.value = getEffectiveBridgeBase() || location.origin;
      els.bridgeUrl.readOnly = true;
    }
    if (els.bridgeUrlHelp) {
      els.bridgeUrlHelp.textContent =
        "Using this page’s address as the bridge. When the trycloudflare URL changes, reload the app from the new link—nothing to paste here.";
    }
  } else {
    if (els.bridgeUrl) {
      els.bridgeUrl.readOnly = false;
      els.bridgeUrl.value = localStorage.getItem(STORAGE_URL) || "";
    }
    if (els.bridgeUrlHelp) {
      els.bridgeUrlHelp.textContent =
        "Your Node bridge (trycloudflare or LAN). Required if you open Scan2Buy from Netlify (s.az-studio.pro) while the app runs on another host.";
    }
  }
}

function loadSettings() {
  if (els.qrBaseUrl) els.qrBaseUrl.value = localStorage.getItem(STORAGE_QR_BASE) || "";
  els.apiKey.value = localStorage.getItem(STORAGE_KEY) || "";
  applySettingsFormState();
  updateCameraPill();
  startBridgePolling();
  const deep = tryConsumeDeepLink();
  updateHints();
  if (deep === "invalid") {
    setGlobalStatusTone("Could not read item from QR link.", "error", 7000);
    void ensureCamera();
    return;
  }
  if (deep === "ok") return;
  void ensureCamera();
}

/** Opened from system camera: `?p=…` (preferred) or `#p=…` on the scanner URL. */
function tryConsumeDeepLink() {
  const search = typeof location !== "undefined" ? location.search : "";
  const hash = typeof location !== "undefined" ? location.hash : "";
  let parsed = search ? extractFromSearchParamP(search) : null;
  if (!parsed && hash.startsWith("#p=")) {
    parsed = extractFromLocationHash(hash);
  }
  if (!parsed) {
    const hadPayloadParam = /(?:^|[?&])p=/u.test(search) || hash.startsWith("#p=");
    return hadPayloadParam ? "invalid" : "none";
  }
  history.replaceState(null, "", `${location.pathname}`);
  showPreview(parsed);
  return "ok";
}

/** In-app scan: `/s/…` short links — slug is looked up on the Node bridge (any host in the QR; we call your Service URL). */
function isShortLinkScanUrl(text) {
  try {
    const u = new URL(String(text).trim());
    return /^\/s\/[A-Za-z0-9_-]+\/?$/iu.test(u.pathname);
  } catch {
    return false;
  }
}

/** @param {string} text */
function shortSlugFromScanUrl(text) {
  try {
    const u = new URL(String(text).trim());
    const m = u.pathname.match(/^\/s\/([^/]+)\/?$/u);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Final URL after redirects carries `?p=` / `#p=` from the stored short-link target. */
function urlHasScanPayload(uStr) {
  try {
    const u = new URL(uStr);
    if (u.searchParams.has("p")) return true;
    if (u.hash.startsWith("#p=")) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Same-origin (or CORS-visible) GET to **your** bridge `/s/{slug}` — no API key.
 * Works when ⚙ Service URL is the tunnel that owns the slug (even if the QR shows `s.…/s/…`).
 */
async function tryResolveShortViaBridgeGetFollow(text) {
  const base = getEffectiveBridgeBase();
  const slug = shortSlugFromScanUrl(text);
  if (!base || !slug) return null;
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(`${base}/s/${slug}`, {
      method: "GET",
      redirect: "follow",
      mode: "cors",
      cache: "no-store",
      signal: ctrl.signal,
    });
    const final = res.url;
    if (!urlHasScanPayload(final)) return null;
    return parseScanPayload(final);
  } catch {
    return null;
  } finally {
    window.clearTimeout(t);
  }
}

async function fetchResolveShortScanUrl(text) {
  const fromRedirect = await tryResolveShortViaBridgeGetFollow(text);
  if (fromRedirect) return fromRedirect;

  const base = getEffectiveBridgeBase();
  const key = els.apiKey.value.trim();
  if (!base || !key) return null;
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(`${base}/api/resolve-scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": key },
      body: JSON.stringify({ url: String(text).trim() }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const j = await res.json();
    if (j.itemId && typeof j.itemId === "string") {
      return { itemId: j.itemId, spec: typeof j.spec === "string" ? j.spec : "" };
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(t);
  }
}

/**
 * @returns {Promise<{ ok: true, parsed: { itemId: string, spec: string } } | { ok: false, reason: "empty" | "resolve" }>}
 */
async function parsePayloadAsync(text) {
  const sync = parseScanPayload(text);
  if (!sync) return { ok: false, reason: "empty" };
  const t = String(text || "").trim();
  const isHttp = /^https?:\/\//iu.test(t);
  if (isHttp && isShortLinkScanUrl(t)) {
    const resolved = await fetchResolveShortScanUrl(t);
    if (resolved) return { ok: true, parsed: resolved };
    if (sync.itemId === t && !sync.spec) {
      setGlobalStatusTone(
        "Could not resolve short link: open the app from the same bridge as the label, or set Service URL in ⚙ if you use Netlify. Unknown slug: shorten again in Labels, or this link may have expired.",
        "error",
        9000,
      );
      return { ok: false, reason: "resolve" };
    }
  }
  return { ok: true, parsed: sync };
}

async function addItemToBringApi(itemId, spec) {
  const base = getEffectiveBridgeBase();
  const key = els.apiKey.value.trim();
  if (!base || !key) {
    throw new Error("Open ⚙: add your secret key" + (base ? "" : " and (if needed) the Service URL."));
  }
  const res = await fetch(`${base}/api/add`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": key,
    },
    body: JSON.stringify({ itemId, spec }),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(bodyText || res.statusText);
  }
}

/** @param {"" | "adding" | "success" | "error"} phase */
function setPreviewSendStatus(text, phase) {
  if (!els.sendStatus) return;
  els.sendStatus.textContent = text || "";
  els.sendStatus.classList.remove("preview-status--adding", "preview-status--success", "preview-status--error");
  if (phase === "adding") els.sendStatus.classList.add("preview-status--adding");
  else if (phase === "success") els.sendStatus.classList.add("preview-status--success");
  else if (phase === "error") els.sendStatus.classList.add("preview-status--error");
}

function showPreview(parsed) {
  pending = parsed;
  if (els.pvName) els.pvName.textContent = parsed.itemId;
  if (els.pvSpec) els.pvSpec.textContent = parsed.spec || "\u2014";
  setPreviewSendStatus("", "");
  if (els.sendBring) els.sendBring.disabled = false;
  if (els.discardPreview) els.discardPreview.disabled = false;
  try {
    els.confirmDialog?.showModal();
  } catch {
    /* showModal unsupported */
  }
}

function hidePreview() {
  if (previewDoneTimer) {
    clearTimeout(previewDoneTimer);
    previewDoneTimer = null;
  }
  pending = null;
  setPreviewSendStatus("", "");
  if (els.confirmDialog?.open) els.confirmDialog.close();
}

async function sendToBring() {
  if (!pending) return;
  const base = getEffectiveBridgeBase();
  const key = els.apiKey.value.trim();
  if (!base || !key) {
    setPreviewSendStatus("Open ⚙: save your secret key" + (base ? "" : " and Service URL if on Netlify."), "error");
    return;
  }
  if (els.sendBring) els.sendBring.disabled = true;
  if (els.discardPreview) els.discardPreview.disabled = true;
  setPreviewSendStatus("Adding…", "adding");
  try {
    await addItemToBringApi(pending.itemId, pending.spec);
    setPreviewSendStatus("Added to shopping list", "success");
    void checkBridge();
    if (els.discardPreview) els.discardPreview.disabled = false;
    if (previewDoneTimer) clearTimeout(previewDoneTimer);
    previewDoneTimer = window.setTimeout(() => {
      previewDoneTimer = null;
      hidePreview();
      els.reader.innerHTML = "";
      void ensureCamera();
    }, 3000);
  } catch (e) {
    setPreviewSendStatus(String(e?.message || e), "error");
    if (els.sendBring) els.sendBring.disabled = false;
    if (els.discardPreview) els.discardPreview.disabled = false;
  }
}

/** @param {Array<{ id: string; label: string }>} cameras */
function pickCameraId(cameras) {
  if (!cameras?.length) return null;
  const prefer = /back|rear|environment|wide|ultra|tele/i;
  const hit = cameras.find((c) => prefer.test(c.label || ""));
  return (hit || cameras[0]).id;
}

function openSettingsModal() {
  if (!els.settingsDialog || els.settingsDialog.open) return;
  applySettingsFormState();
  try {
    els.settingsDialog.showModal();
  } catch {
    /* showModal missing in very old browsers */
  }
}

function closeSettingsModal() {
  if (els.settingsDialog?.open) els.settingsDialog.close();
}

els.toggleSettings.addEventListener("click", () => {
  if (els.settingsDialog?.open) closeSettingsModal();
  else openSettingsModal();
});

els.closeSettings?.addEventListener("click", () => {
  closeSettingsModal();
});

els.settingsDialog?.addEventListener("click", (e) => {
  if (e.target === els.settingsDialog) closeSettingsModal();
});

els.saveSettings.addEventListener("click", () => {
  if (isImplicitBridgeBase()) {
    localStorage.removeItem(STORAGE_URL);
  } else {
    localStorage.setItem(STORAGE_URL, els.bridgeUrl.value.trim());
  }
  if (els.qrBaseUrl) localStorage.setItem(STORAGE_QR_BASE, els.qrBaseUrl.value.trim());
  localStorage.setItem(STORAGE_KEY, els.apiKey.value.trim());
  applySettingsFormState();
  updateHints();
  void checkBridge();
  startBridgePolling();
  closeSettingsModal();
  void ensureCamera();
});

els.bridgeUrl.addEventListener("input", () => {
  if (els.bridgeUrl.readOnly) return;
  updateHints();
  void checkBridge();
});
els.apiKey.addEventListener("input", updateHints);

els.settingsDialog?.addEventListener("open", () => {
  applySettingsFormState();
});

els.recheckBridge.addEventListener("click", () => {
  void checkBridge();
});

els.discardPreview?.addEventListener("click", () => {
  hidePreview();
  els.reader.innerHTML = "";
  void ensureCamera();
});

els.sendBring?.addEventListener("click", () => {
  void sendToBring();
});

els.confirmDialog?.addEventListener("click", (e) => {
  if (e.target !== els.confirmDialog) return;
  if (els.sendStatus?.classList.contains("preview-status--adding")) return;
  hidePreview();
  els.reader.innerHTML = "";
  void ensureCamera();
});

els.confirmDialog?.addEventListener("close", () => {
  if (!pending) return;
  pending = null;
  setPreviewSendStatus("", "");
  els.reader.innerHTML = "";
  void ensureCamera();
  updateHints();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    void stopScanner();
  } else {
    void checkBridge();
    void ensureCamera();
  }
});

window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    void ensureCamera();
  }
});

loadSettings();
