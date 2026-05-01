/**
 * Service URL = bridge base for `/health`, `/api/*`. When the page is already served
 * from that bridge (trycloudflare, localhost, LAN), use `location.origin` so tunnel
 * restarts do not require re-entering a URL.
 */
export const STORAGE_URL = "scan2buy.bridgeUrl";
export const STORAGE_KEY = "scan2buy.apiKey";
export const STORAGE_QR_BASE = "scan2buy.qrBaseUrl";

/**
 * @returns {boolean} True when the app origin is the usual same-host-as-bridge case.
 */
export function isImplicitBridgeBase() {
  if (typeof location === "undefined") return false;
  if (location.protocol !== "http:" && location.protocol !== "https:") return false;
  const h = location.hostname;
  if (h === "localhost" || h === "127.0.0.1") return true;
  if (h.endsWith(".trycloudflare.com")) return true;
  if (
    /^192\.168\.\d{1,3}\.\d{1,3}$/u.test(h) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/u.test(h)
  ) {
    return true;
  }
  return false;
}

/**
 * Bridge base (no trailing slash) for fetches, or "" if unset/unknown.
 * When {@link isImplicitBridgeBase} is true, always uses `location.origin` (stale
 * `scan2buy.bridgeUrl` is ignored).
 */
export function getEffectiveBridgeBase() {
  if (typeof location === "undefined") return "";
  if (isImplicitBridgeBase()) {
    return String(location.origin || "").replace(/\/+$/u, "");
  }
  return (localStorage.getItem(STORAGE_URL) || "").trim().replace(/\/+$/u, "");
}

