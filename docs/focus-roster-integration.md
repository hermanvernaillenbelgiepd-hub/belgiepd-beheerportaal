# FOCUS koppeling – pilot Politie
Contract: BelgaMods, 22/11/2026. GET /api/fivem/roster?dept=politie, header X-FOCUS-Key.
Default OFF: FOCUS_ROSTER_ENABLED=true plus FOCUS_API_KEY (32+ random characters) are required.
FOCUS_API_KEY_OLD is optional for rotation; remove after the FiveM server uses the new key.
Generate a key privately (e.g. openssl rand -hex 32); store in Render and FiveM server secrets only.
Never put the key in code, URLs, browser or chat. Render HTTPS ingress is required.
No CORS, GET only, 60 requests/minute per authenticated key per server instance.
Logs contain timestamp, socket peer IP, HTTP code and successful row count, never credentials or identities.
Technical-center status is in-memory since last server start; the logs retain request history.
Only Politie is enabled in the pilot. Other known services return 404 until their mappings are verified.
Export uses the complete Firestore primary baseline plus current personnel overrides, lifecycle and verified specialty overlay.
No migration, legacy fallback, personnel writes or Discord changes. Errors return 503, never 200 with a fabricated empty list.
Rank codes follow the supplied contract. UNKNOWN is deliberately not a Qbox grade: confirm that FOCUS skips this row without changing it.
Specialty keys include radio_bm, siv_wpr, motor, semi_ano; other labels are normalized to stable lower-case underscore keys.
Explicit negative/empty status omitted; active restriction keys exported separately. Sanction and training detail never exported.
updatedAt omitted until a reliable aggregate personnel change timestamp exists.
Before enabling on MAIN, verify actual rank/status/keys, trusted reverse-proxy client IP logging, and role/restriction coverage with BelgaMods.
