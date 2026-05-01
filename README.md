# Scan2Buy

Private-first, maybe-commercial-later: scan a **QR code** that encodes an item (name, quantity, notes), confirm on screen, then add it to your **Bring!** shopping list on Android.

## What exists today

| Piece | Role |
|--------|------|
| **`web/`** | Mobile-first scanner + **`/qr-generator/`** (30×40 mm preview, **JPEG**; optional **HTTPS `#p=`** QR so the **system camera** opens Scan2Buy with the same **confirm** dialog as in-app). |
| **`server/`** | Tiny **Node 18+** bridge: holds **your** Bring credentials server-side, exposes one HTTP endpoint protected by an **API key**. Short `/s/…` slugs are stored in **`server/data/short-links.json`** (default) so a **bridge restart** does not wipe printed label QRs. |

Bring! does **not** publish a supported public API. This project uses the **unofficial** endpoints wrapped by [`bring-shopping`](https://www.npmjs.com/package/bring-shopping) (same family as Home Assistant’s integration). That can break if Bring changes their app API — plan for that if you ever ship commercially.

## Quick start

### 1. Bridge (runs on your Mac, Raspberry Pi, or VPS)

```bash
cd server
cp .env.example .env
# Edit .env: Bring email/password, list UUID (optional), SCAN2BUY_API_KEY
npm install
```

Start (pick one):

```bash
# From repo root (delegates to server/) or from server/ — Node 20+ reads server/.env
npm run start:env
```

```bash
# From server/ — zsh / bash loads .env then starts without --env-file
cd server && set -a && source .env && set +a && npm start
```

Default URL: `http://127.0.0.1:8788`

On first start, if `BRING_LIST_UUID` is empty, the server prints **all list UUIDs** from your account so you can pin the right one in `.env`.

### 2. Web app

The UI shows **Bridge: online/offline** (polls `GET /health`) and whether the page is a **secure context** for the camera.

**Camera rule:** most phones only allow the camera on **HTTPS** or **`http://localhost`**. If you open the app as `http://192.168.x.x:5500`, the camera is usually **blocked** — that is normal browser behavior. Fix: put the static `web/` files behind **HTTPS** (for example [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) or [ngrok](https://ngrok.com/) pointing at port 5500), or use the in-app **“Paste raw QR text”** flow (no camera).

```bash
cd web
python3 -m http.server 5500 --bind 0.0.0.0
```

Open the app on your computer (or your HTTPS **tunnel** / **trycloudflare** URL on the phone). In **Settings**, save the **secret key** only — the **Service URL** is filled automatically from the current page when you use trycloudflare, `localhost`, or a private LAN address (same host as the bridge; stored values are in **localStorage**). If you open the app from **Netlify** (`s.az-studio.pro`) while the API lives on a different host, set **Service URL** manually. The home screen has **Scanner** and **Label generator** tiles; bookmark once and switch with the tiles.

**Phone on the same Wi‑Fi:** for the bridge URL use your computer’s LAN IP, for example `http://192.168.1.42:8788` (not `127.0.0.1`). The bridge listens on all interfaces (`0.0.0.0`). If the web app is served over **HTTPS** on the phone but the bridge stays on **HTTP**, the browser may block requests (**mixed content**); then tunnel HTTPS to the bridge port as well, or use HTTP for both during LAN tests.

### 2b. HTTPS for your phone (Cloudflare Tunnel, quick tunnels)

This uses Cloudflare’s **`cloudflared`** CLI with **trycloudflare** quick tunnels (good for personal testing). You get real **`https://…`** URLs so the **camera** works on the phone.

**Recommended: one tunnel to the bridge (port 8788).** The Node server serves both the **`web/`** UI and **`POST /api/*`**, so **Scanner**, **Labels**, and **short QR links** (`/s/…`) share the same hostname — no mixed long `…#p=…` URLs because shorten always hits the right host.

1. **Install `cloudflared`** on your Mac (pick one):

   ```bash
   brew install cloudflared
   ```

   Or download from Cloudflare: [Install cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).

2. **Start only the bridge** (from `server/`):

   ```bash
   npm run start:env
   ```

   (or `set -a && source .env && set +a && npm start`)

3. **Tunnel port 8788** (new terminal) — run the script (starts `cloudflared`, rewrites **Netlify** `public/_redirects` from the template, then **git commit + push** that file so a linked Netlify site can deploy the new tunnel URL):

   ```bash
   # from 20_projects/scan2buy — PORT from server/.env if present, default 8788
   npm run tunnel:trycloudflare
   ```

   Skip **git** (only local file + tunnel): `npm run tunnel:trycloudflare:no-push` or set `SCAN2BUY_NETLIFY_GIT_PUSH=0`.

   When the URL is already known (no new tunnel in this run):

   ```bash
   node scripts/cloudflared-tunnel-redirects.mjs --url https://YOUR-HOST.trycloudflare.com --git-push
   ```

   The script writes **`deploy/netlify-redirect/public/_redirects`**. **Push** updates **`https://s.az-studio.pro/…`** after Netlify builds. If you use **Netlify to open the scanner** (not the tunnel host), set **Settings** → **Service URL** to your current **`https://….trycloudflare.com`** (no trailing slash) so **API calls and short links** reach the bridge. If you open the app **directly on the trycloudflare URL**, you only need the **secret key** in Settings.

   Manual: `cloudflared tunnel --url http://127.0.0.1:8788` — then use the `--url … --git-push` one-liner to sync and push Netlify redirects without a second tunnel.

**Alternative: two tunnels** (static `python3 -m http.server` on 5500 + bridge on 8788): you can still do that for local habits, but then **⚙ Bridge URL must be the second hostname** (the one tunneling **8788**), not the static site. If ⚙ points at the web tunnel only, **`/api/shorten` does not exist** and label QRs stay long; the label page will show a short hint toast when that happens.

**Expectations:** quick-tunnel hostnames **change when you restart** `cloudflared`; update the URLs in the phone if you restart tunnels. This path is for **development / personal use** — read Cloudflare’s terms for trycloudflare.

**Stable URL (Mac mini + your domain, DNS e.g. on Netlify):** use a **Cloudflare Named Tunnel** — e.g. one permanent `https://scan2buy.az-studio.pro` for the app and **Service URL**. Step-by-step: [`docs/CLOUDFLARE-NAMED-TUNNEL.md`](docs/CLOUDFLARE-NAMED-TUNNEL.md). Optional **LaunchAgents**: [`deploy/macos/README.md`](deploy/macos/README.md).

Official docs: [Try Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).

### 3. Printable QR labels (30 × 40 mm)

With the static server running (`python3 -m http.server …` from `web/`), open:

**`/qr-generator/`** — e.g. `http://localhost:5500/qr-generator/`

Enter **item**, **quantity**, and **notes**. The preview is a **30 × 40 mm** portrait layout (white field, padded QR, text with margin from the bottom; no card frame). **Save JPEG** exports that label at the same real-world size, then **rotates it 90° left** into a **landscape** image (40 × 30 mm on screen) so it is easy to share, open in Photos, or send to a printer.

**Label QR:** set **QR / link base** in scanner **⚙** to your Netlify redirect host (e.g. **`https://s.az-studio.pro`**). Then every printed link uses that host: **`?p=…`** deep links and **`/s/…`** short links from the bridge are rewritten to **`s.az-studio.pro/…`**, which Netlify forwards to the same path on your tunnel (`s.az-studio.pro/abc` → tunnel `/abc`). Re-print labels only when the **payload** changes, not when the trycloudflare hostname changes. **Service URL** stays the real bridge for `fetch`. Legacy **`#p=`** still works on the tunnel host directly.

### 4. QR content (manual)

Encode **JSON** (see [`docs/QR-PAYLOAD.md`](docs/QR-PAYLOAD.md)). Example payload:

```json
{"v":1,"itemId":"Oat milk","qty":2,"notes":"barista"}
```

## Roadmap (suggested)

1. **Done (MVP):** QR scan → confirm → Bring via bridge.  
2. **Next:** Barcode (same flow, lookup table), NFC URL → same JSON.  
3. **Later:** Auth per user, multi-tenant hosting, official partner path if Bring ever offers one.

## Legal / product

- **Bring** is a trademark of Bring! Labs AG; this repo is **not** affiliated with them.  
- For a future commercial product, get proper legal review and preferably a **supported** integration or explicit permission.
