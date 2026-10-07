# sanctum

Public content board / personal posting platform. Zero-dependency vanilla JS frontend (native ES modules + plain CSS, no build step) with Node.js/Express + MongoDB backend.

## Naming

- The product is **sanctum** (lowercase). The former name "exxk" is retired — never reintroduce it in UI, copy, comments, or identifiers.
- Use `sanctum` in all user-visible text: page `<title>`, RSS feed title, header `<h1>`, footer, body copy.

## Stack

- **Frontend:** `public/index.html` (markup), `public/css/*.css` (styles), `public/js/*.js` (ES modules, entry `main.js`)
- **Backend:** `server.js` (Express + Mongoose)
- **Fonts:** self-hosted Newsreader (display/headlines), Manrope (body/UI), and Press Start 2P (tip jar)
- **Auth:** Bearer token via `AUTH_TOKEN` env var (timing-safe comparison)
- **Storage:** MongoDB. Media bytes live in GridFS (`/api/media/:id`); posts keep a `{ fileId }` reference. Legacy posts may still carry inline base64 data URIs until backfilled (`npm run migrate:media`).

## Architecture

```text
public/index.html   — markup for the 3 views + dialogs, #sanctum-config JSON block, <script type="module">
public/css/         — base (tokens, themes, fonts), board, post, admin, stats, dialogs, ambient
public/fonts/       — self-hosted fonts and licenses
public/vendor/      — pinned three.js r160 browser module and license
public/js/          — ES modules (see below); package.json {"type":"module"} lets Node tests import them
server.js           — Express API + static file server (serves public/ only)
lib/analytics.js    — analytics aggregate models, referrer normalization, summary query
package.json        — dependencies (express, mongoose, cors, dotenv, express-rate-limit)
.env                — MONGODB_URI, PORT, AUTH_TOKEN, ANALYTICS_ENABLED (default on)

Frontend modules (public/js), imports only point down this list — no cycles:
├── main.js               entry: imports, hashchange → route(), calls each init*()
├── router.js             route(): shows a view, calls its loader
├── board.js post.js admin.js compose.js tip.js   views (each owns its listeners via init*())
├── compose-media.js      compose's write/preview toggle + media tiles (imported by compose.js only)
├── appearance-boot.js    classic script before CSS: applies the persisted theme
├── appearance-state.js   pure appearance transitions and storage validation
├── theme.js              sole appearance controller: storage, attributes, ambient lifecycle
├── sun.js drizzle.js moon.js  ambient canvas adapters; moon.js is the 2D fallback
├── moon-gl.js            lazy-loaded three.js moon renderer
├── confirm.js            delete dialog
├── stats.js              admin stats dashboard (imported by admin.js; router clears it)
├── analytics.js          pageview collection, called after successful board/post loads
├── analytics-state.js    pure navigation tracker: one view per visit, drops stale loads
├── board-params.js       parseBoardParams / boardHash (hash <-> filter state)
├── api.js auth.js        fetch wrapper; admin token + 30-min session timer
├── markdown.js utils.js  pure helpers (escHtml, dates, publish state, renderMarkdown)
├── moon-phase.js         pure moon maths: moonInfo (phase, % lit, name), moonPosition, moonLabel
├── config.js state.js    server-injected config; shared mutable board/editor state
└── storage-migration.js  exxk_* → sanctum_* (side-effect module)

API endpoints:
├── GET    /api/posts             — list posts (public, strips media data)
├── GET    /api/counts            — per-category totals of public posts (board tab counts)
├── GET    /api/posts/:id         — get single post (public)
├── POST   /api/posts             — create post (auth required)
├── PUT    /api/posts/:id         — update post (auth required)
├── DELETE /api/posts/:id         — delete post (auth required)
├── POST   /api/analytics/pageview — record a board/post pageview (public, 1 KB body, rate-limited)
├── GET    /api/analytics/summary — ?days=7|30|90 dashboard summary (auth required)
└── GET    /api/auth/check        — verify token (auth required)
```

**Analytics:** Anonymous daily aggregates only, in `analyticstraffics` and `analyticsreactions` (unique per day + dimensions, TTL 90 days, UTC days). Never store IPs, user agents, full referrer URLs, search terms, or visitor/session IDs. Analytics write failures must never fail a page view or reaction. Admin-token browsing and owner reactions are excluded. See README "Visitor analytics" for metric definitions.

**Data model:** Each post has `postId, title, category, content, media[{id,type,fileId}], createdAt, updatedAt` (plus status/publishAt/tags). Max 10 media items; legacy items may carry `data` inline. Post IDs are `post_<timestamp>_<random>`.

**Auth flow:** Admin enters token at `#/admin` → stored in `sessionStorage` → sent as `Authorization: Bearer <token>` header on write requests → server validates with timing-safe comparison against `AUTH_TOKEN` env var.

**Public/Admin split:** All content is publicly readable. Only create, update, and delete require auth. The admin panel at `#/admin` provides a compose/edit UI.

## Design Direction

Clean, minimal, typographic. Neutral palette, generous whitespace, flat cards with subtle borders. Newsreader for display text, Manrope for UI/body.

- Light theme: near-white bg (`#fafaf8`), dark ink (`#1a1a1a`)
- Dark theme: deep neutral (`#111111` bg, `#e5e5e3` ink)
- Moon theme: deep navy (`#0d1220` bg, `#ece8da` ink); moon mode is a separate toggle, like sun mode
- All colors via CSS variables — never hardcode hex in component styles
- Transitions: 0.2–0.3s ease for interactions

## Categories

thought, reflection, poem, story, lyric, sketch, sound, note

## Key Conventions

- IMPORTANT: No build step and no bundler. CSS lives in `public/css`, JS in `public/js` as native ES modules. Keep modules small (aim < 300 lines), keep imports acyclic (views never import the router; leaf modules like `utils`/`markdown`/`board-params` must not touch the DOM at import time), and keep `index.html` to markup.
- Server config reaches the client only through the `#sanctum-config` JSON block that `serveIndex` fills in. There is no inline script, so the CSP is `script-src 'self'` — don't add one.
- All visual styling uses CSS custom properties (`--bg`, `--ink`, `--accent`, etc.). All themes override the same variables.
- Uploads are sent as base64 data URIs, then stored in GridFS by the server. Max 12MB per file, max 10 per post.
- All user content rendered via `escHtml()` for XSS safety — never inject raw user content.
- Confirm dialogs required before any destructive action (delete post).
- The compose form handles both create and edit flows via `state.editingId`.

## Storage Keys

All browser storage keys are namespaced `sanctum_*`:

- `localStorage.sanctum_theme` — `light` / `dark` / `moon`
- `localStorage.sanctum_sun` — sun mode on
- `localStorage.sanctum_sun_prev` — theme to restore when sun mode is turned off
- `localStorage.sanctum_moon_prev` — theme to restore when moon mode is turned off
- `localStorage.sanctum_drizzle` — drizzle settings override (JSON)
- `localStorage.sanctum_react_<postId>_<type>` — per-post reaction flags
- `sessionStorage.sanctum_admin_token` — admin session token

IMPORTANT: `public/js/storage-migration.js` runs a one-time, idempotent `exxk_*` → `sanctum_*` migration. `main.js` must import it FIRST (modules that read storage at load also import it). Do not remove it as part of unrelated work.

When renaming a storage key, always ship a migration — never drop user state.

## Don't / Do

- Keep app code vanilla JS. The pinned, locally vendored three.js module is the only runtime library and loads only for moon mode.
- Don't store sensitive data in localStorage (only theme preference). Token goes in sessionStorage.
- Don't use `innerHTML` with unsanitized user input — always use `escHtml()`.
- Do keep JS modules small and single-purpose (target under ~300 lines; `drizzle.js` is the known exception). Split by responsibility when one grows past that.
- Do test both light and dark themes when changing any colors or UI elements.
- Do add unit tests (`test/frontend-units.test.js`) when changing the pure helpers, and run `docs/frontend-smoke-checklist.md` after structural frontend changes. `npm test` needs a local mongod.
