# sanctum

A public content board and personal posting platform. Anyone can read; only the owner can publish. The frontend uses vanilla JS (native ES modules and plain CSS, no build step), with a locally vendored three.js module loaded only for moon mode. It is served by a Node.js/Express + MongoDB backend.

## Features

- Public board with category filters and individual post pages
- Admin panel (`#/admin`) for creating, editing, and deleting posts
- Media uploads (raster images, audio, video; no SVG) stored in MongoDB GridFS
- Full-text search with paged results
- Per-post reactions, view counts, tags, and scheduled publishing
- Tip jar via Stripe Checkout
- RSS feed at `/feed.xml`
- Light/dark/moon themes, plus ambient drizzle, sun, and a phase-accurate 3D moon with a 2D fallback

Categories: thought, reflection, poem, story, lyric, sketch, sound, note.

## Requirements

- Node.js (ES modules; the built-in test runner is used)
- A running MongoDB instance

## Getting started

```bash
npm install
cp .env.example .env   # or create .env by hand, see below
npm run dev            # nodemon, or: npm start
```

Then open http://localhost:3001.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string, e.g. `mongodb://localhost:27017/sanctum` |
| `PORT` | HTTP port (default in local `.env`: `3001`) |
| `AUTH_TOKEN` | Admin bearer token, compared in constant time |
| `CORS_ORIGIN` | Allowed CORS origin, e.g. `http://localhost:3001` |
| `PUBLIC_URL` | Public base URL of the site |
| `STRIPE_SECRET_KEY` | Stripe secret key for the tip jar. Use a `sk_test_` key locally |
| `NODE_ENV` | `production` in deployment |

Keep real secrets out of version control. Production values live in Railway.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Run the server |
| `npm run dev` | Run with nodemon |
| `npm test` | Run the test suite (needs a local mongod) |
| `npm run test:ui` | Run Chromium interaction and visual regression tests |
| `npm run migrate:media` | Move legacy inline base64 media into GridFS |

For a first browser-test run, install its pinned browser with `npx playwright install chromium`. The UI suite serves deterministic fixture data locally and does not require MongoDB.

Visual snapshot baselines (`test/ui-browser.spec.js-snapshots/*-linux.png`) are Linux/Chromium only, and CI is their source of truth: the `ui` job runs in the `mcr.microsoft.com/playwright:v1.55.0-noble` image, pinned to the `@playwright/test` version. On macOS or Windows the snapshot tests have no baselines and will fail; rely on CI for them. To regenerate after an intended visual change, run the CI workflow manually with **update-snapshots** checked, download the `snapshot-baselines` artifact into `test/ui-browser.spec.js-snapshots/`, and commit it. Locally, the same image gives matching output:

```sh
docker run --rm -v "$PWD":/work -w /work mcr.microsoft.com/playwright:v1.55.0-noble \
  sh -c "npm ci && npx playwright test test/ui-browser.spec.js --update-snapshots"
```

## API

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/posts` | no | List posts (media data stripped). Supports `limit`, `category`, and `q` search; the feed pages by `createdAt` cursor, search pages by `offset` (capped at 1000) and returns `nextOffset` |
| GET | `/api/counts` | no | Per-category totals of public posts |
| GET | `/api/posts/:id` | no | Get a single post |
| POST | `/api/posts` | yes | Create a post |
| PUT | `/api/posts/:id` | yes | Update a post |
| DELETE | `/api/posts/:id` | yes | Delete a post |
| GET | `/api/media/:id` | no | Stream media from GridFS |
| GET | `/api/auth/check` | yes | Verify the admin token |
| POST | `/api/tip` | no | Create a Stripe tip checkout session |
| GET | `/api/tip/:sessionId` | no | Look up a tip session |
| GET | `/feed.xml` | no | RSS feed (also `/rss`, `/feed`) |
| GET | `/health` | no | Health check |

Authenticated requests send `Authorization: Bearer <AUTH_TOKEN>`. Requests whose bearer token fails validation are rate-limited per IP (10 per 15 minutes across `/api/`); valid tokens and anonymous reads are unaffected.

Media responses are sent with a sandbox CSP and `Content-Disposition: inline`; files stored with an unsafe type are served as attachments.

## Project layout

```text
public/index.html   markup for the views and dialogs
public/css/         base (tokens, themes), board, post, admin, dialogs, ambient
public/js/          ES modules, entry point main.js
public/fonts/       self-hosted font files and licenses
public/vendor/      pinned three.js browser module and license
server.js           Express API and static file server
scripts/            maintenance scripts (media migration)
test/               tests, including frontend unit tests
docs/               notes and the frontend smoke checklist
```

See [CLAUDE.md](CLAUDE.md) for architecture details and conventions, and [docs/frontend-smoke-checklist.md](docs/frontend-smoke-checklist.md) for manual checks after structural frontend changes.

## Deployment

Configured for Railway (`railway.toml`, `nixpacks.toml`, `start.sh`).

## Visitor analytics

After logging in at `#/admin`, select **stats** for daily pageviews, popular posts,
referral hostnames, and reaction totals. Choose the last 7, 30 (default), or 90 UTC
calendar days, including today. The chart has an expandable daily totals table.

A pageview means a successful public board or post display. Initial loads,
reloads, and navigation between views count; board searches, filters, pagination,
failed loads, admin screens, and browsing with an admin token do not. Successful
anonymous reactions are counted server-side. Existing lifetime counters remain
separate and can differ from these browser-recorded, date-range totals. No history
is inferred from lifetime counters.

Referrals use the original document referrer's hostname for every view in that
page's lifetime. Missing and same-site referrers appear as **direct / internal**.
Paths, query strings, search terms, visitor IPs, user agents, cookies, and visitor
or session IDs are not stored in analytics. Counts measure recorded activity,
not unique visitors; blockers, automated requests, and forged events can affect them.

MongoDB stores daily aggregates in `analyticstraffics` and `analyticsreactions`,
with atomic increments and unique dimension indexes. Aggregates expire 90 days
after their UTC day begins; queries exclude expired records even before MongoDB's
TTL cleanup runs. Analytics starts on release and retains no raw event history.
Deleted or unpublished posts appear as **Unavailable post** in historical rankings.

Set `ANALYTICS_ENABLED=false` to stop collection and display the disabled state;
it defaults to enabled. The switch does not erase existing aggregates. Collection
failures leave content and reactions usable and log a generic server error.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/analytics/pageview` | no | Record `{ target: "board" }` or `{ target: "post", postId }`, with optional `referrer` hostname; returns 204, capped at 1 KB and 120 requests/minute/IP |
| GET | `/api/analytics/summary?days=30` | yes | Summary, zero-filled daily totals, top ten posts/sources, and reaction breakdown; accepts 7, 30, or 90 days and returns exclusive UTC end boundary |

For release verification, browse the public board and a published post in a
browser without an admin session, then react once. Log in separately and confirm
the UTC day's totals and post ranking update. Verify the anonymous summary request
returns 401 and that disabled analytics leaves public content working.

## AI writing assistant

Sanctum includes an optional admin writing agent with archive retrieval, source citations, independent evaluations, draft recovery, usage tracking, and a server-enforced publish gate. See [AI authoring setup and workflow](docs/ai-authoring.md). It is disabled until backend OpenAI credentials and a model are configured.
