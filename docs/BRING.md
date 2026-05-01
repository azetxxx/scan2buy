# Bring! integration notes

## Official status

Bring! does not document a **public, stable** HTTP API for third-party apps. The **Bring** mobile apps talk to Bring’s servers over private endpoints.

## What Scan2Buy uses

The **`server/`** bridge uses [`bring-shopping`](https://www.npmjs.com/package/bring-shopping) (MIT), a community-maintained client aligned with how the official apps call Bring. The same approach powers ecosystem tools (for example the [Home Assistant Bring integration](https://www.home-assistant.io/integrations/bring/)).

**Risks:** Bring may change or rate-limit undocumented endpoints. For personal use this is usually acceptable; for a commercial product you need a contingency (another list provider, manual export, or a formal partnership).

## Credentials

- **Never** put your Bring email/password in the web app or in QR codes.
- Keep them in **`server/.env`** on a machine you control.
- Rotate **`SCAN2BUY_API_KEY`** if you suspect the bridge was exposed.

## List UUID

After first successful login, the server logs list names and UUIDs if `BRING_LIST_UUID` is empty — pick the right UUID and set it in `.env` so items always go to the same list.

## Python alternative

If you prefer Python, [`bring-api` on PyPI](https://pypi.org/project/bring-api/) (`Bring.save_item`, `batch_update_list`) is the sibling ecosystem used by Home Assistant. The JSON payload in this repo stays the same; only the bridge implementation changes.
