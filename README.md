# sanctum

An audio-first personal publishing app with a warm, monospace liner-notes interface. Anyone can listen and browse; only the owner can upload or publish. The frontend uses vanilla JS, native ES modules and plain CSS with no build step, served by Express and MongoDB.

## Features

- Discover with the newest release and six ruled recent-release rows
- Searchable, paginated Tracks collection with category filters, newest/oldest sorting, real totals and individual track pages
- One persistent player with seeking, volume/mute, previous/next and an editable Next up queue
- Streamed audio uploads up to 100 MB per file; optional cover art, artist, description and waveform
- Archive preserves every text, image, audio and video post, with UTC year/month grouping, category/tag filters and shared links
- Owner administration (type `/admin`; there is no public link), drafts, scheduling, editing and deletion
- GridFS media storage and byte-range streaming; images/video retain the 12 MB limit
- Existing reactions, view analytics, tags, RSS, optional Stripe tips and optional AI authoring
- Fixed paper/ink palette, rust accents, self-hosted IBM Plex Mono and square controls; see [design specification](DESIGN.md)

The music views select posts containing audio, regardless of their original category. Categories remain thought, reflection, poem, story, lyric, sketch, sound and note. New audio uploads default to sound. Existing content needs no database migration.

## Requirements

- Node.js (ES modules; the built-in test runner is used)
- A running MongoDB instance

## Getting started

```bash
npm install
cp .env.example .env   # or create .env by hand, see below
npm run dev            # nodemon, or: npm start
```

Then open http://localhost:3001. Development requests read the current HTML from disk, so frontend edits stay in sync without restarting the server. Backend changes still require a restart (`npm run dev` handles this automatically).

### Environment variables

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string, e.g. `mongodb://localhost:27017/sanctum` |
| `PORT` | HTTP port (default in local `.env`: `3001`) |
| `AUTH_TOKEN` | Admin master token, at least 32 random characters (production refuses to start otherwise). Generate one with `openssl rand -hex 32`. See [Security](#security) |
| `CORS_ORIGIN` | Allowed CORS origin, e.g. `http://localhost:3001` |
| `PUBLIC_URL` | Public base URL of the site. Required in production: RSS links, the HTTPS redirect, Stripe return links and the default CORS origin use it instead of the request `Host` |
| `STRIPE_SECRET_KEY` | Stripe secret key for the tip jar. Use a `sk_test_` key locally |
| `ANALYTICS_ENABLED` | Anonymous daily analytics; defaults to on, set `false` to disable |
| `NODE_ENV` | `production` in deployment |

The optional AI assistant has its own variables (`AI_ENABLED`, `OPENAI_API_KEY`, `OPENAI_MODEL`, …); see [docs/ai-authoring.md](docs/ai-authoring.md) and `.env.example`.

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
| GET | `/api/posts` | no | List posts (media data stripped). Supports `limit`, `category`, `tag`, `hasAudio=true`, and `q` search; the feed pages by a tie-safe `createdAt` + `_id` cursor, search pages by `offset` (capped at 1000) and returns `nextOffset` |
| GET | `/api/posts/summary` | no | Public catalog totals and year/category facets (see [Collection browsing](#collection-browsing)) |
| GET | `/api/counts` | no | Per-category totals of public posts |
| GET | `/api/posts/:id` | no | Get a single post |
| POST | `/api/posts` | yes | Create a post |
| PUT | `/api/posts/:id` | yes | Update a post |
| DELETE | `/api/posts/:id` | yes | Delete a post |
| GET | `/api/media/:id` | public posts | Stream media from GridFS; files of drafts, scheduled posts or no post need auth |
| GET | `/api/posts/:id/media/:mediaId` | public posts | Seekable legacy inline attachment; no view increment |
| GET | `/api/auth/check` | yes | Verify the admin token |
| POST | `/api/auth/session` | yes | Exchange the master token (or renew a live session) for `{ token, expiresAt }` |
| POST | `/api/tip` | no | Create a Stripe tip checkout session |
| GET | `/api/tip/:sessionId` | no | Look up a tip session |
| GET | `/feed.xml` | no | RSS feed (also `/rss`, `/feed`) |
| GET | `/health` | no | Health check |
| GET | `/admin`, `/admin/upload` | no | Redirect to `#/admin` / `#/admin/upload` |

Authenticated requests send `Authorization: Bearer <token>`, where the token is either a session token (the browser) or the master `AUTH_TOKEN` (scripts). See [Security](#security).

Media responses are sent with a sandbox CSP and `Content-Disposition: inline`; files stored with an unsafe type are served as attachments.

## Security

**Admin access.** There is no admin link in the interface. The owner types `/admin` (or `/admin/upload`), and the server redirects into the hash-routed admin view.

**Sessions.** The login form sends the master `AUTH_TOKEN` once, to `POST /api/auth/session`, and receives a session token in the form `sess.<issued>.<expires>.<hmac>`. The token is signed with HMAC-SHA256, keyed by `AUTH_TOKEN` (`lib/auth-session.js`). Only the session token is kept, in memory and `sessionStorage.sanctum_admin_token`; the master token is never persisted in the browser. Sessions last 30 minutes, renew on activity, and expire 12 hours after login at the latest. Rotating `AUTH_TOKEN` revokes every session. Tokens travel only in the `Authorization` header, never in URLs, and are never echoed in responses or logs; a test sweeps responses to enforce this. Comparisons are constant-time, and requests with an invalid bearer token are rate-limited per IP (10 per 15 minutes across `/api/`).

**Private content.** Authenticated API responses are sent with `Cache-Control: private, no-store`, and every API response varies on `Authorization`, so shared caches never serve owner views of drafts. Drafts, scheduled posts and their media return 404 to anonymous requests.

**Request limits.** Public JSON bodies are capped at 256 KB (pageviews at 1 KB). The 50 MB legacy base64 post body is parsed only after authentication; multipart uploads are authenticated before parsing.

**Headers.** The page CSP allows scripts only from this origin (`script-src 'self'`, with no inline script) and sets `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`. Every response carries HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy` and `Permissions-Policy`; `X-Powered-By` is removed. Unhandled errors return short JSON, never a stack trace.

**Production requirements.** `NODE_ENV=production` refuses to start without an `AUTH_TOKEN` of at least 32 characters. Set `PUBLIC_URL`: RSS links, the HTTPS redirect, Stripe return links and the default CORS origin use it rather than the request `Host` header.

## Project layout

```text
public/index.html   markup for the views and dialogs
public/css/         base (fixed tokens), music, board, post, admin, stats, dialogs
public/js/          ES modules, entry point main.js
public/fonts/       self-hosted font files and licenses
server.js           Express API and static file server
lib/                server modules: auth sessions, uploads, media streaming, catalog, analytics, AI
scripts/            maintenance scripts (media migration, AI index)
test/               tests, including frontend unit tests
docs/               notes and the frontend smoke checklist
```

See [DESIGN.md](DESIGN.md) for the reference and visual system. See [CLAUDE.md](CLAUDE.md) for architecture details and conventions, and [docs/frontend-smoke-checklist.md](docs/frontend-smoke-checklist.md) for manual checks after structural frontend changes.

## Tracks and uploads

Routes are `#/` (Discover), `#/tracks?q=...`, `#/archive`, `#/post/:id` and `#/admin` (the server redirects `/admin` and `/admin/upload` there). Upload opens `#/admin/upload`, authenticating before showing the editor. Old `#/?category=...`, search and tag links still open the Archive.

Post records retain their existing identifiers and media array. `artist` is optional and defaults to sanctum. Audio entries may carry `duration` in seconds and up to 128 normalized waveform `peaks`. These are display metadata, not authoritative playback timing. Waveforms are extracted in the browser for supported files up to 32 MB; larger files use the normal seek slider. Existing attachments without metadata stay playable. Inline attachments get a byte-range URL without embedding their data in list responses; the legacy read path does not increment views.

`GET /api/posts?hasAudio=true` filters in MongoDB before pagination and returns an `audio` summary array and `artwork` URL. Existing list fields are retained and no binary media is embedded.

`POST /api/posts` and `PUT /api/posts/:id` accept both the existing JSON format and authenticated multipart forms. A multipart form has one `post` JSON field containing the existing post fields and a media manifest. Each new file is referenced by `upload`, matching its multipart part name (`audio`, `artwork` or `media_<id>`). Example manifest entry: `{ "id": "media_recording", "type": "audio/mpeg", "upload": "audio" }`. Retain existing media through their `fileId`; omit an item to remove it on update. The editor manages these references automatically.

Busboy streams directly into GridFS with a 100 × 1024²-byte audio ceiling and 12 × 1024²-byte image/video ceiling, up to ten attachments. The JSON/base64 upload path retains its original 12 MB/file ceiling but is further capped by the 50 MB JSON request-body limit, so legacy JSON clients carrying several large attachments may be rejected; use the multipart form for large or many files. Audio post descriptions may be empty; text-only creations require content. Multipart writes clean up new files on validation, storage or cancellation failures. Replaced files are deleted only after the post write succeeds. The server and browser allow ten minutes per upload; production proxy limits still need release verification.

The player starts only after a user action. A play action captures the currently loaded collection as its queue. Navigation, search and rendering do not replace it. Upcoming entries can be dragged, moved with buttons, removed, or shift-clicked to remove. At the final track it stops; queue and playback position are not persisted across reloads. Views remain views, not play counts.

## Deployment

Configured for Railway (`nixpacks.toml`, `start.sh`). Set `NODE_ENV=production`, `MONGODB_URI`, a strong `AUTH_TOKEN` and `PUBLIC_URL` in the service variables. After deploying, type `/admin`, log in, and confirm `sessionStorage.sanctum_admin_token` starts with `sess.`.

## Visitor analytics

After logging in at `/admin`, select **stats** for daily pageviews, popular posts,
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

## Collection browsing

`GET /api/posts` accepts `year=YYYY` (UTC) and `sort=newest|oldest`, alongside existing `hasAudio`, `category`, `tag`, `q`, and pagination parameters. Full-text searches retain relevance ordering. Existing clients keep the same default ordering and cursor format.

`GET /api/posts/summary` accepts the same content filters and returns `{ total, knownDurationSec, unknownDurationCount, years: [{ year, count }], categories: { [category]: count } }` across the entire matching public collection. Year/category facets ignore their own selected filter; totals include all selected filters. Drafts and future-scheduled posts are always excluded, even with an admin token. Invalid nonempty years return 400. Durations include all audio attachments; partial totals are labeled as known duration.

Filters are represented in the hash URL. For example: `#/tracks?category=sketch&sort=oldest` and `#/archive?year=2025`. Old root-filter links remain supported. The public upload action appears after owner authentication; anonymous owners can still enter at `/admin/upload`.
