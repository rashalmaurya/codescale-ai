# Hosted CodeScale gateway (keys that work anywhere)

1. Push this `deploy/` folder to a GitHub repo.
2. Create a web service from it (Render: New > Blueprint, it reads `render.yaml`. Fly.io, Railway, Cloud Run also work with the Dockerfile).
3. Set two environment variables on the service:
   - `GROQ_API_KEY` = your real Groq key (stays on the host only)
   - `ADMIN_TOKEN` = 24+ random characters, e.g. `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
4. Keep a persistent disk mounted at `/data` (render.yaml does this). It holds the key fingerprints and usage counters.
5. Open `https://YOUR-SERVICE/health`. You should see `{"ok":true,...}`.
6. In CodeScale > API Keys > Public gateway: paste the https address and the same ADMIN_TOKEN, press Connect.

Use `https://YOUR-SERVICE/v1` as the base URL with any OpenAI-compatible SDK and `Authorization: Bearer csk_...`.

Notes
- Keys are made in the panel. The host only gets hashes, never the keys.
- Revoke, edit and delete in the panel reach the host before the panel says done.
- No disk? Keys re-sync whenever the panel is open, but usage counters reset on restart.
- Rotate ADMIN_TOKEN by changing it on the host, then press Update connection in the panel.
