# Northline

Northline is a privacy-first Canadian microblogging web app. It is a chronological town square with provincial filters, safety tools, and no third-party tracking.

## Features

- Chronological home feed with **Latest** and **Following** tabs
- Provincial and territorial filters across Canada
- Posts, replies, quotes, likes, boosts, and bookmarks
- Profile pages, follows, mutes, blocks, and muted keywords
- Search for people, posts, and hashtags
- Image uploads with metadata stripped on the server
- Personal information warnings before publishing posts that look like they contain a phone number, SIN, or street address
- Safety Center, reporting, and a moderator queue
- Account settings, session management, PIPEDA-style data export, and account deletion
- Demo accounts for trying the square without creating a new login

## Local development

```bash
npm install
env -u DATABASE_URL npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

- **Sign in as Demo User** or **Sign in as Demo Moderator**
- Shared demo password: `Northline-Demo-2026`

Local data lives in `.pglite/`. Published deployments use Postgres via `DATABASE_URL`.

## Production

```bash
npm install
npm run build
env -u DATABASE_URL npm start
```

`npm run build` runs the Next.js production build and applies SQL migrations when `DATABASE_URL` is set.

## Scripts

- `npm run dev` — local development server on port 3000
- `npm run build` — production build and migrations
- `npm start` — production server on port 3000
- `npm run typecheck` — TypeScript check

## Project layout

- `src/app/` — pages and API routes
- `src/components/` — UI components
- `src/lib/` — auth, database, feed, safety, and text helpers
- `migrations/` — Postgres schema
- `scripts/migrate.mjs` — applies migrations on published builds
- `cursor-app.json` — declares the published app’s Postgres database

## Privacy notes

Northline stores accounts, posts, and safety data in its own database. Session cookies are HTTP-only. Uploaded images are re-encoded as WebP so EXIF metadata is removed. Search engines are asked not to index the site.
