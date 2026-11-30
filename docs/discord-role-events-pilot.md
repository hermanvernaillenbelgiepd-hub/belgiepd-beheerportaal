# Discord role-change event bridge (TEST pilot)

The portal can receive **invalidation-only** notifications from the existing Discord bot. The bot, not the portal web process, listens to Discord Gateway events `GUILD_MEMBER_UPDATE`, `GUILD_MEMBER_REMOVE`, and `GUILD_MEMBER_ADD`, requiring the privileged **Server Members / GUILD_MEMBERS** Gateway Intent.

1. Configure the **same new, random, 32+ character secret** as `BPD_DISCORD_ROLE_EVENT_SECRET` on the preview Render service and on the Discord bot. Do not reuse the OAuth client secret, Discord bot token, or any Firestore credential. Never commit the secret to Git.
2. The bot sends `POST https://belgiepd-sollicitaties-preview.onrender.com/api/discord/role-event` with `Content-Type: application/json` and an exact JSON UTF-8 body such as:

   ```json
   {"event":"GUILD_MEMBER_UPDATE","guildId":"123456789012345678","discordId":"298799630458552323"}
   ```

   Substitute the actual guild and member IDs. No role IDs may be supplied. Construct the timestamp as current Unix **seconds** and send `X-BPD-Role-Event-Timestamp: <seconds>`. Sign the byte sequence `<seconds>.<raw-json-body>` with HMAC-SHA256 using the shared secret. Send `X-BPD-Role-Event-Signature: sha256=<lowercase-hex-digest>`.
3. The web server checks the signature, timestamp (90-second validity), event type and exact guild ID, then invalidates two in-memory authorization caches. It **does not accept roles from the event** or grant access. The next protected API request fetches current roles from Discord's trusted guild-members endpoint. While that proof is pending or unavailable following an event, stale privileges are denied.
4. The existing 60-second verification remains enabled as a safety net. Do **not** lengthen it before validating the real bot's Gateway intent, event delivery and user-interface refresh behaviour end to end.

The route is disabled (404) until `BPD_DISCORD_ROLE_EVENT_SECRET` is configured. A malformed or unsigned notification is rejected (401). This pilot is on `modern-test` only; no changes have been made to MAIN.

## Audit and manual grants

* `bpd_discord_role_audit` records every **valid signed event** received by the portal, including its type, subject and timestamp. Invalid signatures get a privacy-safe warning log without identity data.
* A successful REST-verified role or membership **change** is written together with an append-only before/after audit record in a single Firestore transaction. Identical repeated reads do not create duplicate change events.
* Manual role proposals, approvals, rejections and revocations continue to use existing `bpd_manual_role_requests/{id}/audit` and `bpd_portal_users/{id}/audit`. Direct permission overrides continue to use `bpd_permission_audit`. Nothing in this integration writes to these manual grants.
* The signed event is only an invalidation notice; neither role IDs in untrusted events nor bot credentials are persisted or exposed to the browser. Review all audit collections under restricted technical administration.
