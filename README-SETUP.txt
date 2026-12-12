# Gatwick Control — Vercel multiplayer setup

This package includes:
- `index.html` — the Gatwick Control website
- `api/room.js` — the multiplayer room API
- `vercel.json` — Vercel routing/headers

## Important: connect a Redis database

The API stores room state in Upstash Redis so different Vercel function instances can share rooms.

1. Create a free Redis database at https://console.upstash.com/
2. Open the database and find its **REST API** section.
3. Copy the REST URL and REST token.
4. In Vercel, open your Gatwick Control project → **Settings → Environment Variables**.
5. Add these two variables (Production, and Preview too if you use Preview deployments):
   - `UPSTASH_REDIS_REST_URL` = your Upstash REST URL
   - `UPSTASH_REDIS_REST_TOKEN` = your Upstash REST token
6. Save, then go to **Deployments** and redeploy the latest deployment.

Do not put the Redis token in `index.html` or commit it to GitHub.

## GitHub layout

Upload the contents of this folder to the root of your existing repository. The layout must be:

    index.html
    vercel.json
    api/
      room.js

After pushing to GitHub, wait for Vercel to deploy. The room API will be available at `/api/room`.

Rooms expire after 24 hours. Players who stop polling are removed after 45 seconds.
