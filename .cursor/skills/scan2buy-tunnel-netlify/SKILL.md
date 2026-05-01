---
name: scan2buy-tunnel-netlify
description: Restarts the Scan2Buy Node bridge, starts a new Cloudflare trycloudflare tunnel, regenerates Netlify public/_redirects, and pushes the links repo. Use when the user restarts the server, needs a new tunnel URL, or mentions cloudflared, trycloudflare, _redirects, s.az-studio.pro, or git push for deploy/netlify-redirect.
---

# Scan2Buy tunnel and Netlify redirect

## Context (do not duplicate in tasks)

- **Bridge:** `20_projects/scan2buy/server` — `npm run start:env` (default `PORT=8788` in `server/.env`). Serves the **web** app and **API** on one origin.
- **Quick tunnel:** `cloudflared tunnel --url http://127.0.0.1:8788` — hostname changes when you start a **new** tunnel (restarting the Node app alone does **not** create a new URL).
- **Netlify redirect site:** `deploy/netlify-redirect/` is a **separate** Git repository ([github.com/azetxxx/links](https://github.com/azetxxx/links)). The monorepo **ignores** that folder (`deploy/netlify-redirect/` in `20_projects/scan2buy/.gitignore`).
- **Automation script:** `scripts/cloudflared-tunnel-redirects.mjs` — parses the first `https://….trycloudflare.com` from `cloudflared` output, writes `public/_redirects` from `public/_redirects.template`, and with `--git-push` runs `git add/commit/push` in **`deploy/netlify-redirect/`** (not the parent monorepo).
- **NPM:** from `20_projects/scan2buy`, `npm run tunnel:trycloudflare` = script **with** `--git-push`. Use `npm run tunnel:trycloudflare:no-push` to skip git.
- **Web app:** `web/bridge-config.mjs` — on `*.trycloudflare.com` (and localhost / LAN heuristics), **Service URL** = `location.origin` so the user only saves the **secret key** in Settings.

## Restart checklist (run on the user’s machine)

1. **Stop** the current bridge: process listening on `8788` (e.g. `lsof -i :8788`, then `kill` the Node PID).
2. **Stop** an old **8788** `cloudflared` if you are replacing the tunnel (optional if multiple tunnels are OK; one tunnel to 8788 is typical).
3. **Start** the bridge: `cd` to `20_projects/scan2buy` → `npm run start:env`. Wait for `GET http://127.0.0.1:8788/health` → `ok`.
4. **Start tunnel + redirect + push:** from the same `scan2buy` root → `npm run tunnel:trycloudflare`. This blocks (keeps `cloudflared` running) and, after the URL appears, updates `_redirects` and pushes `main` on **links** (needs Git auth).
5. **User:** open the **new** `https://….trycloudflare.com` in the phone browser; only **secret key** in Settings (when on trycloudflare). If they use **Netlify** (`s.az-studio.pro`), wait for Netlify to deploy the pushed `_redirects`.

## If push fails

- `git` needs credentials for `https://github.com/azetxxx/links.git` (or use SSH `git@github.com:azetxxx/links.git`).

## Manual only

- `node scripts/cloudflared-tunnel-redirects.mjs --url https://NEW.trycloudflare.com --git-push` — regenerate `_redirects` without spawning `cloudflared` (e.g. tunnel already running elsewhere).

## Do not

- Commit `server/.env` or secrets. Do not re-add `deploy/netlify-redirect` to the parent monorepo index (it is gitignored on purpose).
