# Giv'er

Giv'er is a privacy-first microblogging web app built in Canada and open to anyone, anywhere. It is a chronological town square with optional location, safety tools, and no third-party tracking.

## Features

- Chronological home feed with **Latest** and **Following** tabs
- Optional location on profiles and an Anywhere feed filter
- Posts, replies, quotes, likes, boosts, and bookmarks
- Profile pages, follows, mutes, blocks, and muted keywords
- Profile pictures that can be uploaded, replaced, or removed
- Search for people, posts, and hashtags
- Image uploads with metadata stripped on the server
- Privacy-safe GIPHY GIF search for posts and replies, proxied on the server so browsers never talk to GIPHY
- Personal information warnings before publishing posts that look like they contain a phone number, ID-like number, or street address
- Safety Center, reporting, and a moderator queue
- Privacy-safe admin dashboard for signup totals, public member listings, and open reports
- Account settings, session management, recovery codes, password reset, full JSON data export, and account deletion
- Installable mobile web app support for iPhone and Android, with an offline fallback that never caches private feeds or API responses

## Local development

```bash
npm install
env -u DATABASE_URL npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and create an account.

Local data lives in `.pglite/`. Set `DATA_DIR` to keep the embedded database and uploaded images under one persistent directory. When `DATABASE_URL` is set, the app uses Postgres instead.

GIF search is disabled on live deployments. The existing GIPHY proxy and copy-on-attach design is restricted to local mock testing because [GIPHY’s published integration guidance](https://developers.giphy.com/docs/api/best-practices/) does not allow proxying or storing copies. Normal image and GIF uploads still work.

Admin access is controlled with `ADMIN_HANDLES`, a comma-separated list of handles. Matching is case-insensitive and a leading `@` is optional. In production, the dashboard is disabled until `ADMIN_HANDLES` explicitly names the owner. The first-account and moderator fallbacks remain available for local development only.

## Production

```bash
npm install
npm run build
env -u DATABASE_URL npm start
```

`npm start` binds to `0.0.0.0` and uses `PORT` when it is set, otherwise port 3000. `npm run build` runs the Next.js production build and applies SQL migrations when `DATABASE_URL` is set.

## Fly.io

The included `Dockerfile` and `fly.toml` target the `northline` Fly app, mount a `giver_data` volume at `/data`, and set `DATA_DIR=/data`. The Node server listens on `0.0.0.0:3000`, matching `internal_port`. The VM is sized at 1 GB so the embedded PGlite database can start reliably. Adjust the app name or region at deploy time if needed.

```bash
fly volumes create giver_data --region iad
fly deploy
```

## Scripts

- `npm run dev` — local development server on port 3000
- `npm run build` — production build and migrations
- `npm start` — production server on port 3000
- `npm run typecheck` — TypeScript check
- `VERIFY_PASSWORD=... node scripts/verify-security.mjs` — local security checks
- `node scripts/verify-recovery.mjs` — recovery code and password reset checks
- `VERIFY_PASSWORD=... node scripts/verify-admin.mjs` — admin access and dashboard checks
- `node scripts/verify-giphy.mjs` — GIPHY proxy, SSRF allowlist, and GIF attach checks
- `VERIFY_PASSWORD=... node scripts/verify-avatars.mjs` — profile picture upload, replace, and remove checks

## Project layout

- `src/app/` — pages and API routes
- `src/components/` — UI components
- `src/lib/` — auth, database, feed, safety, and text helpers
- `migrations/` — Postgres schema
- `scripts/migrate.mjs` — applies migrations on published builds
- `cursor-app.json` — declares the published app’s Postgres database

## Privacy notes

Giv'er stores accounts, posts, and safety data in its own database. Session cookies are HTTP-only. Recovery codes are stored as salted hashes. Password reset works with those codes and does not need an email service. If `RESEND_API_KEY` and a sender address such as `EMAIL_FROM` are added later, email reset links can use the reserved reset-token table. Uploaded images and profile pictures are re-encoded as WebP so EXIF metadata is removed. Live GIF search is off pending a GIPHY-compliant integration that fits Giv’er’s privacy design. Search engines are asked not to index the site.
