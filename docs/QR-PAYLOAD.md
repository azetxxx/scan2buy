# QR payload format

The scanner treats the QR **text** as UTF-8. Supported shapes:

## 1. Canonical JSON (recommended)

```json
{
  "v": 1,
  "itemId": "Item name as it should appear in Bring",
  "qty": 2,
  "notes": "Optional free text"
}
```

Rules:

- **`v`**: must be number `1` (lets us evolve the format later).
- **`itemId`**: required, non-empty string. This becomes the Bring item name.
- **`qty`**: optional positive integer. If omitted, treated as `1`. Encoded into Bring’s **specification** field (Bring has no separate quantity column in the legacy `saveItem` path).
- **`notes`**: optional string. Appended to the specification together with quantity.

The bridge maps `(qty, notes)` → a single Bring **specification** string, for example: `×2 · barista`.

## 2. Plain text fallback

If the payload is **not** valid JSON, the whole string (trimmed) is used as **`itemId`** with empty specification.

## 3. Open-in-app URL (system camera)

If the QR encodes a **full HTTPS URL** to your Scan2Buy scanner page with a payload, the phone’s **camera app** can open the browser and show the same **confirm** dialog as an in-app scan.

**Preferred (survives Netlify → tunnel redirects):** query parameter **`?p=`** (UTF-8 JSON v1 object as in §1, then **Base64URL**-encoded):

```text
https://<your-static-or-tunnel-host>/?p=<base64url(json)>
```

**Legacy:** hash **`#p=`** (same encoding) still works when the URL is opened **directly** on the app host; fragments are **not** sent to a redirect server, so do **not** use `#p=` if the link first hits a short redirect domain.

```text
https://<your-scan2buy-host>/#p=<base64url(json)>
```

Example (payload only; encode the JSON for real use):

```text
https://abc.trycloudflare.com/#p=eyJ2IjoxLCJpdGVtSWQiOiJPaGF0bWlsY2gifQ
```

Rules:

- **`#p=`** is fixed; everything after it is one Base64URL string of the **same JSON** as §1 (no line breaks).
- The page must be the **scanner** (`index.html` / site root) so `app.js` can read `location.hash` on load.
- **Label generator:** over **http/https** it always builds `https://<this-host>/#p=…` from the same origin as the Labels page (no extra field). If **Service URL** + **API key** are saved in Scanner **⚙** on the same browser, it automatically uses the bridge **short** URL `…/s/…` when the bridge accepts `/api/shorten`. Opening the label file as **file://** falls back to raw JSON in the QR (no web origin).

### Short bridge link (`/s/…`)

The Bring **bridge** can register a long deep link and return a shorter `GET /s/:slug` URL (see README). The phone opens the short URL; the bridge responds with **302** to the full `https://…#p=…` URL. The **in-app** scanner cannot decode short URLs alone; use long `…#p=…` or JSON if you scan only inside Scan2Buy.

## Generating QRs

Use any QR generator (contacts app, `qrencode`, label printer software, etc.) with **either** raw JSON (§1) **or** the URL form (§3).

**Built-in:** open **`/qr-generator/`** on the static site (folder `web/qr-generator/`) for a **30 × 40 mm** label preview and a **JPEG export** (same label, rotated to landscape for easy sharing). Use **Scanner page URL** there when you want camera-app → browser flow.

Example `qrencode`:

```bash
qrencode -o oat.png ' {"v":1,"itemId":"Oat milk","qty":1} '
```
