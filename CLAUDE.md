# sanctum

Public content board / personal posting platform. Single-file HTML frontend with Node.js/Express + MongoDB backend.

## Naming

- The product is **sanctum** (lowercase). The former name "exxk" is retired — never reintroduce it in UI, copy, comments, or identifiers.
- Use `sanctum` in all user-visible text: page `<title>`, RSS feed title, header `<h1>`, footer, body copy.

## Stack

- **Frontend:** `public/index.html` (HTML + CSS + vanilla JS, single file)
- **Backend:** `server.js` (Express + Mongoose)
- **Fonts:** Newsreader (display/headlines), Manrope (body/UI) via Google Fonts
- **Auth:** Bearer token via `AUTH_TOKEN` env var (timing-safe comparison)
- **Storage:** MongoDB. Media stored as base64 data URIs inline on post documents.

## Architecture

```text
public/index.html   — frontend (CSS + HTML + vanilla JS)
server.js           — Express API + static file server (serves public/ only)
package.json        — dependencies (express, mongoose, cors, dotenv, express-rate-limit)
.env                — MONGODB_URI, PORT, AUTH_TOKEN

Frontend (hash-based routing):
├── CSS: light/dark theme via CSS variables on html[data-theme]
├── HTML: 3 views — board (#/), single post (#/post/:id), admin (#/admin)
└── JS: theme init → utils → API layer → router → board/post/admin rendering → compose/media → confirm dialog

API endpoints:
├── GET    /api/posts             — list posts (public, strips media data)
├── GET    /api/posts/:id         — get single post (public)
├── POST   /api/posts             — create post (auth required)
├── PUT    /api/posts/:id         — update post (auth required)
├── DELETE /api/posts/:id         — delete post (auth required)
└── GET    /api/auth/check        — verify token (auth required)
```

**Data model:** Each post has `postId, title, category, content, media[{id,type,data}], createdAt, updatedAt`. Media stored inline on the post document (max 10 items). Post IDs are `post_<timestamp>_<random>`.

**Auth flow:** Admin enters token at `#/admin` → stored in `sessionStorage` → sent as `Authorization: Bearer <token>` header on write requests → server validates with timing-safe comparison against `AUTH_TOKEN` env var.

**Public/Admin split:** All content is publicly readable. Only create, update, and delete require auth. The admin panel at `#/admin` provides a compose/edit UI.

## Design Direction

Clean, minimal, typographic. Neutral palette, generous whitespace, flat cards with subtle borders. Newsreader for display text, Manrope for UI/body.

- Light theme: near-white bg (`#fafaf8`), dark ink (`#1a1a1a`)
- Dark theme: deep neutral (`#111111` bg, `#e5e5e3` ink)
- All colors via CSS variables — never hardcode hex in component styles
- Transitions: 0.2–0.3s ease for interactions

## Categories

thought, reflection, poem, story, lyric, sketch, sound, note

## Key Conventions

- IMPORTANT: This is a single-file app. All CSS, HTML, and JS live in `public/index.html`. Don't split into separate files.
- All visual styling uses CSS custom properties (`--bg`, `--ink`, `--accent`, etc.). Both themes override the same variables.
- Media files are stored as base64 data URIs on post documents. Max 12MB per file, max 10 per post.
- All user content rendered via `escHtml()` for XSS safety — never inject raw user content.
- Confirm dialogs required before any destructive action (delete post).
- The compose form handles both create and edit flows via `state.editingId`.

## Storage Keys

All browser storage keys are namespaced `sanctum_*`:

- `localStorage.sanctum_theme` — `light` / `dark`
- `localStorage.sanctum_sun` — sun mode on
- `localStorage.sanctum_sun_prev` — theme to restore when sun mode is turned off
- `localStorage.sanctum_drizzle` — drizzle settings override (JSON)
- `localStorage.sanctum_react_<postId>_<type>` — per-post reaction flags
- `sessionStorage.sanctum_admin_token` — admin session token

IMPORTANT: `public/index.html` runs a one-time, idempotent `exxk_*` → `sanctum_*` migration at the top of its main script. Do not remove it as part of unrelated work.

When renaming a storage key, always ship a migration — never drop user state.

## Don't / Do

- Don't add external JS libraries — keep it zero-dependency vanilla JS.
- Don't store sensitive data in localStorage (only theme preference). Token goes in sessionStorage.
- Don't use `innerHTML` with unsanitized user input — always use `escHtml()`.
- Do keep the file under 1000 lines. If approaching that, refactor for conciseness rather than splitting files.
- Do test both light and dark themes when changing any colors or UI elements.
