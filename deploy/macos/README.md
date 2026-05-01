# macOS LaunchAgents for Scan2Buy

Copy the **`.example`** plists to `~/Library/LaunchAgents/`, remove `.example` from the filename, **edit placeholders**, then:

```bash
launchctl load ~/Library/LaunchAgents/com.scan2buy.bridge.plist
launchctl load ~/Library/LaunchAgents/com.scan2buy.cloudflared.plist
```

Unload:

```bash
launchctl unload ~/Library/LaunchAgents/com.scan2buy.bridge.plist
launchctl unload ~/Library/LaunchAgents/com.scan2buy.cloudflared.plist
```

## Placeholders

| File | Edit |
|------|------|
| `com.scan2buy.bridge.plist.example` | `__REPO_SERVER_DIR__` → absolute path to `…/scan2buy/server`. `__NODE_BIN__` → output of `which node` (Homebrew often `/opt/homebrew/bin/node` on Apple Silicon). |
| `com.scan2buy.cloudflared.plist.example` | `__CLOUDFLARED_BIN__` → `which cloudflared`. Replace `scan2buy` in `tunnel run scan2buy` with your **tunnel name** from Cloudflare. |

Logs (optional): create `/tmp` paths or use `~/Library/Logs/Scan2Buy/` and add `StandardOutPath` / `StandardErrorPath` to the plist if you want file logs.

Full setup: [`docs/CLOUDFLARE-NAMED-TUNNEL.md`](../../docs/CLOUDFLARE-NAMED-TUNNEL.md).
