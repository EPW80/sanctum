# sanctum

Audio-first personal publishing app with Discover, Tracks, an Archive of existing mixed content and a persistent player. Vanilla JS frontend (native ES modules + plain CSS, no build step) with Express, MongoDB, GridFS and streamed multipart uploads through Busboy.

## Naming

- The product is **sanctum** (lowercase). The former name "exxk" is retired — never reintroduce it in UI, copy, comments, or identifiers.
- Use `sanctum` in all user-visible text: page `<title>`, RSS feed title, header `<h1>`, footer, body copy.

## Stack

- **Frontend:** `public/index.html` (markup), `public/css/*.css` (styles), `public/js/*.js` (ES modules, entry `main.js`)
- **Backend:** `server.js` (Express + Mongoose)
- **Fonts:** self-hosted IBM Plex Mono for all interface and content typography.
- **Auth:** Bearer token via `AUTH_TOKEN` env var (timing-safe comparison)
- **Storage:** MongoDB. Media bytes live in GridFS (`/api/media/:id`); posts keep a `{ fileId }` reference. Legacy posts may still carry inline base64 data URIs until backfilled (`npm run migrate:media`).

## Architecture

```text
public/index.html   — markup for music, archive, post, admin, shared navigation/player and dialogs, #sanctum-config JSON block, <script type="module">
public/css/         — base (Index tokens/fonts), music, board, post, admin, stats, dialogs
public/fonts/       — self-hosted fonts and licenses
public/js/          — ES modules (see below); package.json {"type":"module"} lets Node tests import them
server.js           — Express API + static file server (serves public/ only)
lib/analytics.js    — analytics aggregate models, referrer normalization, summary query
lib/uploads.js      — streamed multipart post writes and failure cleanup
lib/media-stream.js — shared GridFS/legacy inline byte-range responses
lib/auth-session.js — master-token check and HMAC-signed short-lived admin session tokens
package.json        — dependencies (express, mongoose, cors, dotenv, express-rate-limit, busboy)
.env                — MONGODB_URI, PORT, AUTH_TOKEN, ANALYTICS_ENABLED (default on)

Frontend modules (public/js), imports only point down this list — no cycles:
├── main.js               entry: imports, hashchange → route(), calls each init*()
├── router.js             route(): shows a view, calls its loader
├── board.js post.js admin.js compose.js tip.js   views (each owns its listeners via init*())
├── compose-media.js      compose's write/preview toggle + media tiles (imported by compose.js only)
├── music.js              Discover/Tracks rendering and audio-only pagination
├── music-data.js         pure track normalization, queue boundaries, waveform peaks
├── player.js             one shared audio element; controls and captured queue
├── upload.js             multipart XHR transport with progress/cancel
├── confirm.js            delete dialog
├── stats.js              admin stats dashboard (imported by admin.js; router clears it)
├── analytics.js          pageview collection, called after successful board/post loads
├── analytics-state.js    pure navigation tracker: one view per visit, drops stale loads
├── board-params.js       parseBoardParams / boardHash (hash <-> filter state)
├── api.js auth.js        fetch wrapper; admin token + 30-min session timer
├── markdown.js utils.js  pure helpers (escHtml, dates, publish state, renderMarkdown)
├── config.js state.js    server-injected config; shared mutable board/editor state
└── storage-migration.js  exxk_* → sanctum_* (side-effect module)

API endpoints:
├── GET    /api/posts             — list posts (public, strips media data)
├── GET    /api/posts/summary     — public catalog totals and year/category facets
├── GET    /api/counts            — per-category totals of public posts (board tab counts)
├── GET    /api/posts/:id         — get single post (public)
├── POST   /api/posts             — create post (auth required)
├── PUT    /api/posts/:id         — update post (auth required)
├── DELETE /api/posts/:id         — delete post (auth required)
├── POST   /api/analytics/pageview — record a board/post pageview (public, 1 KB body, rate-limited)
├── GET    /api/analytics/summary — ?days=7|30|90 dashboard summary (auth required)
├── GET    /api/auth/check        — verify token (auth required)
└── POST   /api/auth/session      — exchange master token / renew session for a short-lived session token (auth required)
```

**Analytics:** Anonymous daily aggregates only, in `analyticstraffics` and `analyticsreactions` (unique per day + dimensions, TTL 90 days, UTC days). Never store IPs, user agents, full referrer URLs, search terms, or visitor/session IDs. Analytics write failures must never fail a page view or reaction. Admin-token browsing and owner reactions are excluded. See README "Visitor analytics" for metric definitions.

**Data model:** Each post has `postId, title, category, content, media[{id,type,fileId}], createdAt, updatedAt` (plus status/publishAt/tags). Max 10 media items; multipart audio is limited to 100 MB and other media to 12 MB. Legacy items may carry `data` inline. Descriptions may be empty for audio posts. Missing artist defaults to sanctum. No schema backfill is required. Post IDs are `post_<timestamp>_<random>`.

**Auth flow:** There is no admin link in the UI; the owner types `/admin` (server redirects to `#/admin`). The master token is sent once to `POST /api/auth/session` and exchanged for a session token (`lib/auth-session.js`: HMAC-SHA256 keyed by `AUTH_TOKEN`, 30-min sliding, 12-h cap). Only the session token is stored in `sessionStorage` and sent as `Authorization: Bearer <token>`. The server accepts either the master token (scripts) or a live session. Never persist the master token in the browser, never put a token in a URL, and never echo it in responses or logs.

**Public/Admin split:** All content is publicly readable. Only create, update, and delete require auth. The admin panel at `#/admin` provides a compose/edit UI.

## Design Direction

Read [DESIGN.md](DESIGN.md). Follow **1a Index** from `design_handoff_sanctum_redesign/`: warm paper, ink rules and player, rust accents, square corners, self-hosted IBM Plex Mono. Keep interface copy lowercase while preserving authored content. There is one fixed light palette and no theme/ambient controls.

Use semantic CSS variables. Small accent text/focus and white-on-rust button fills have separate accessible tokens. Layouts target 1180px with 40px gutters, stacking below 800px. Public uploads are owner-only; anonymous owners enter through `#/admin/upload`.

## Categories

thought, reflection, poem, story, lyric, sketch, sound, note

## Key Conventions

- IMPORTANT: No build step and no bundler. CSS lives in `public/css`, JS in `public/js` as native ES modules. Keep modules small (aim < 300 lines), keep imports acyclic (views never import the router; leaf modules like `utils`/`markdown`/`board-params` must not touch the DOM at import time), and keep `index.html` to markup.
- Server config reaches the client only through the `#sanctum-config` JSON block that `serveIndex` fills in. There is no inline script, so the CSP is `script-src 'self'` — don't add one.
- Component styling uses CSS custom properties (`--bg`, `--ink`, `--accent`, etc.) from one light palette.
- New uploads use multipart streams directly into GridFS, authenticated before parsing. Keep the JSON/base64 path for legacy clients (12 MB/file); multipart permits 100 MB audio and 12 MB other files, max 10 items. Do not buffer whole audio recordings on the server. New multipart files are request-owned until the post write commits; cleanup failures/cancellation and delete replaced files only after a successful write.
- All user content rendered via `escHtml()` for XSS safety — never inject raw user content.
- Confirm dialogs required before any destructive action (delete post).
- The compose form handles both create and edit flows via `state.editingId`.

## Storage Keys

All browser storage keys are namespaced `sanctum_*`:

- `localStorage.sanctum_react_<postId>_<type>` — per-post reaction flags
- `sessionStorage.sanctum_admin_token` — short-lived admin session token (`sess.…`), never the master token

IMPORTANT: `public/js/storage-migration.js` runs a one-time, idempotent `exxk_*` → `sanctum_*` migration. `main.js` must import it FIRST (modules that read storage at load also import it). Do not remove it as part of unrelated work.

When renaming a storage key, always ship a migration — never drop user state.

## Don't / Do

- Keep frontend code vanilla JS without a bundler. Initialize the single global player before routing; routed views must never create their own audio elements.
- Do not store sensitive data in localStorage. Token goes in sessionStorage; reaction flags may use localStorage.
- Don't use `innerHTML` with unsanitized user input — always use `escHtml()`.
- Keep JS modules small and single-purpose, targeting under 300 lines. Split by responsibility when needed.
- Test the fixed appearance at mobile/desktop widths and verify saved/OS theme preferences cannot affect it.
- Do add unit tests (`test/frontend-units.test.js`) when changing the pure helpers, and run `docs/frontend-smoke-checklist.md` after structural frontend changes. `npm test` needs a local mongod.

## Music behavior

`#/` is Discover, `#/tracks?q=...` is the music collection, and `#/archive` is the full original board. Old root filter links still select Archive. `#/post/:id` and `#/admin` remain compatible; `#/admin/upload` opens composition after login.

Audio eligibility is derived from media MIME type. `GET /api/posts?hasAudio=true` filters before paging. List summaries include an `audio` array and `artwork` URL without binary data. Existing post categories, IDs, AI provenance and view/reaction totals remain intact.

A play action captures the loaded collection as the queue. Navigation/search/pagination may rebind visible buttons but must not replace the queue or audio element. Stop at the last item. Never autoplay on page load or persist queue/position on reload. Playback errors must offer retry or another track. Waveform peaks are optional display data; limit browser decoding to files up to 32 MB and use a normal seek bar otherwise.

History scroll restoration is manual so cached collections can restore their loaded pages and scroll positions. Analytics records Discover/Tracks/Archive as existing board targets; it does not introduce play counts.

## Index browsing and queue

`lib/catalog.js` shares listing filters and public summary aggregation. Lists accept UTC `year` and `sort=newest|oldest`; relevance-sorted search keeps its existing offset paging. Catalog totals ignore pagination; facets ignore their own selected filter. Summaries never include drafts or scheduled items, even for the owner. Category taxonomy and post schema are unchanged.

Archive year/month/day grouping uses UTC. Queue edits only affect upcoming items; do not reset the global audio source while moving or removing them. Opening the queue exposes full transport controls on mobile. The editor uses explicit saves, not autosave. `stats-data.js` pairs the 90-day visual into 45 bars while preserving the complete daily table.
