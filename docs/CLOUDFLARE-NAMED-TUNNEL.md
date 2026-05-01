# Stable HTTPS URL: Mac mini + Cloudflare Named Tunnel + external DNS (e.g. Netlify)

**If you use `scan2buy.az-studio.pro` for the Netlify redirect site** (short link → trycloudflare), that hostname **must not** also point at a Cloudflare Tunnel — pick another subdomain for a named tunnel (e.g. **`app.az-studio.pro`** or **`bridge.az-studio.pro`**) and a matching **CNAME** to `…cfargotunnel.com` in Netlify DNS.

**Example for tunnel-only setup:** `scan2buy.az-studio.pro` with **CNAME** `scan2buy` → Cloudflare’s tunnel target (same idea with a different label if `scan2buy` is reserved for Netlify).

Use this when you want **one permanent hostname** for Scan2Buy: same origin for the **Scanner**, **`/qr-generator/`**, **`POST /api/*`**, and **`/s/…`** short links. No changing `trycloudflare.com` URLs after restarts.

**Cost:** Cloudflare Tunnel + DNS records are typically **free** for personal use; you already pay for the domain. Mac mini stays on and connected.

---

## What you need

- **Mac mini** (or any Mac) with Node 18+ and this repo’s `server/` running on **port 8788** (default).
- **`cloudflared`** installed (`brew install cloudflared`).
- A **Cloudflare account** (free). You use Cloudflare only for **Zero Trust / Tunnels**, not necessarily for hosting DNS.
- Your **domain** with DNS at **Netlify** (or any provider where you can add a **CNAME**).

---

## 1. Create a Named Tunnel in Cloudflare

1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Zero Trust** (it may ask to pick a team name once; free tier is enough).
2. **Networks** → **Tunnels** → **Create a tunnel**.
3. Choose **Cloudflared**, name the tunnel (e.g. `scan2buy`), **Save tunnel**.
4. Copy the **install command** shown (contains a token). On the Mac mini, run it **once** — it installs the connector credentials under `~/.cloudflared/`.

Alternatively from the Mac:

```bash
cloudflared tunnel login
cloudflared tunnel create scan2buy
```

Note the **Tunnel ID** (UUID) from the output or from the dashboard.

---

## 2. Public hostname → `http://127.0.0.1:8788`

In **Zero Trust** → **Networks** → **Tunnels** → your tunnel → **Public Hostname**:

| Field | Example |
|--------|--------|
| **Hostname** | `scan2buy.az-studio.pro` |
| **Service** | **HTTP** |
| **URL** | `http://127.0.0.1:8788` |

Save.

**DNS stays on Netlify:** you do **not** have to move the domain to Cloudflare. After saving, the dashboard shows a **CNAME** you must create at Netlify (step 3). Until that CNAME exists, the hostname will not resolve correctly.

Traffic for `https://scan2buy.az-studio.pro` goes: browser → Cloudflare edge → **tunnel** → your Mac’s port **8788** when `cloudflared` is running.

---

## 3. DNS at Netlify (domain stays on Netlify nameservers)

Cloudflare will show a **CNAME** target for your tunnel, usually:

```text
<your-tunnel-id>.cfargotunnel.com
```

In **Netlify** → domain **`az-studio.pro`** → **DNS records**:

- **Type:** CNAME  
- **Name:** `scan2buy` (this creates **`scan2buy.az-studio.pro`**)  
- **Value:** `<tunnel-id>.cfargotunnel.com` (exact value from the Cloudflare tunnel UI)  
- TTL: default or 300s  

Do **not** point this hostname at Netlify’s load balancer if you want traffic to hit the **Mac mini tunnel** — the CNAME to `cfargotunnel.com` is what sends visitors to Cloudflare → tunnel → your bridge.

DNS propagation can take a few minutes.

**Check:** `https://scan2buy.az-studio.pro/health` should return plain `ok` when the bridge and tunnel are running.

---

## 4. Start the bridge on the Mac mini

From this repo:

```bash
cd server
npm install
cp .env.example .env   # if needed
# edit .env: BRING_*, SCAN2BUY_API_KEY
npm run start:env
```

Leave it running (or use **LaunchAgent** below).

---

## 5. Run the tunnel (named)

If the dashboard gave you a **token** install flow, you may already have a service. Otherwise run:

```bash
cloudflared tunnel run scan2buy
```

Use the **exact tunnel name** you created. Ensure the tunnel’s **ingress** in Zero Trust matches your public hostname → `http://127.0.0.1:8788` (the dashboard usually writes `config.yml` when you use the UI).

---

## 6. Scan2Buy app settings (phone / browser)

- Open **`https://scan2buy.az-studio.pro/`** (bookmark this).
- **⚙ Service URL:** `https://scan2buy.az-studio.pro` (same origin, **no** trailing slash required but trim spaces).
- **API key:** same value as `SCAN2BUY_API_KEY` in `server/.env`.

One hostname for UI + API + short links.

---

## 7. Autostart after reboot (macOS)

Use **LaunchAgents** so `cloudflared` and the bridge start at login (or use **LaunchDaemons** for system-wide start — see Apple docs).

Examples (copy, edit paths, then load):

```bash
cp deploy/macos/com.scan2buy.cloudflared.plist.example ~/Library/LaunchAgents/com.scan2buy.cloudflared.plist
# Edit plist: tunnel name, full path to cloudflared
launchctl load ~/Library/LaunchAgents/com.scan2buy.cloudflared.plist
```

```bash
cp deploy/macos/com.scan2buy.bridge.plist.example ~/Library/LaunchAgents/com.scan2buy.bridge.plist
# Edit plist: paths to node, repo server directory
launchctl load ~/Library/LaunchAgents/com.scan2buy.bridge.plist
```

See [`deploy/macos/README.md`](../deploy/macos/README.md) for placeholders.

---

## Troubleshooting

| Symptom | Check |
|--------|--------|
| **522 / error** from Cloudflare | Mac off, `cloudflared` not running, or bridge not listening on 8788. |
| **SSL errors** | Let Cloudflare handle HTTPS to the client; origin stays HTTP on localhost — correct for tunnel. |
| **CNAME conflicts** | Remove old A/CNAME for the same **`scan2buy`** host on `az-studio.pro` pointing elsewhere. |
| **Mixed / wrong UI** | Open only `https://scan2buy.az-studio.pro` — not an old trycloudflare URL. |

---

## Official references

- [Cloudflare Tunnel documentation](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
- [Private network / public hostname](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/get-started/create-remote-tunnel/)
- [Install cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)

Cloudflare’s UI changes over time; if a menu name differs, search their docs for **Cloudflare Tunnel** and **Public hostname**.
