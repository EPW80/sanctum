# exxk sanctum

Private, encrypted personal journal and creative portfolio. Single-file HTML frontend with Node.js/Express + MongoDB backend.

## Stack

- **Frontend:** `public/index.html` (HTML + CSS + vanilla JS, single file)
- **Backend:** `server.js` (Express + Mongoose)
- **Fonts:** Newsreader (display/headlines), Manrope (body/UI) via Google Fonts
- **Crypto:** Web Crypto API (AES-256-GCM, PBKDF2 key derivation, SHA-256 hashing)
- **Storage:** MongoDB (primary) + localStorage (offline fallback). Encrypted blob for entries+media, plaintext for theme/name.
- **Media:** base64 data URIs stored inside the encrypted blob

## Architecture

```text
public/index.html   — frontend (CSS + HTML + vanilla JS)
server.js           — Express API + static file server (serves public/ only)
package.json        — dependencies (express, mongoose, cors, dotenv)
.env                — MONGODB_URI, PORT

Frontend:
├── CSS: all styles including light/dark theme via CSS variables on html[data-theme]
├── HTML: login screen → app shell (header/nav, journal view, settings view, compose modal, lightbox, confirm dialog)
└── JS: theme init → crypto utils → API layer → state management → auth → data persistence → rendering → compose/media → settings/export

API endpoints:
├── GET    /api/vault/:hash       — check if vault exists
├── GET    /api/vault/:hash/data  — get encrypted blob
├── PUT    /api/vault/:hash       — create/update encrypted blob
└── DELETE /api/vault/:hash       — delete vault
```

**Data model:** `entries[]` array + `mediaStore{}` object, encrypted together as one localStorage value (`sanctum_data`). Each entry has `id, title, category, content, media[], timestamp`. Media references link to base64 strings in `mediaStore` by ID.

**Auth flow:** passphrase → SHA-256 hash stored in `sanctum_hash` (localStorage) and used as vault ID in MongoDB → PBKDF2 derives AES-256-GCM key → encrypts/decrypts the data blob. First visit creates the hash; subsequent visits compare. MongoDB is checked first, falling back to localStorage.

**Sync strategy:** On login, prefer MongoDB data (more recent). On every save, write to both localStorage and MongoDB. The server never sees plaintext — only encrypted blobs keyed by passphrase hash.

## Design Direction

Intimate, warm, analog-journal aesthetic. Earth tones, serif display type, subtle paper-grain texture overlay, gentle transitions. NOT generic tech UI — this should feel like a leather-bound notebook.

- Light theme: warm parchment tones (`#f5f0e8` bg, `#2c2418` ink)
- Dark theme: deep warm noir (`#1a1714` bg, `#e8e0d4` ink, `#c9a06c` gold accent)
- All colors via CSS variables — never hardcode hex in component styles
- Transitions: 0.3s cubic-bezier for interactions, 0.4s ease for theme switches

## Categories

thought, reflection, poem, story, lyric, sketch, sound, note

## Key Conventions

- IMPORTANT: This is a single-file app. All CSS, HTML, and JS live in `public/index.html`. Don't split into separate files.
- All visual styling uses CSS custom properties (`--bg`, `--ink`, `--accent`, etc.). Both themes override the same variables.
- Media files are stored as base64 data URIs inside the encrypted blob. Max 50MB per file.
- Entry rendering uses `escHtml()` for XSS safety — never inject raw user content.
- Confirm dialogs required before any destructive action (delete entry, clear all).
- The compose modal handles both create and edit flows via `editingId` state.

## Don't / Do

- Don't add external JS libraries — keep it zero-dependency vanilla JS.
- Don't store unencrypted user content in localStorage (only theme preference and passphrase hash).
- Don't use `innerHTML` with unsanitized user input — always use `escHtml()`.
- Do preserve the warm, intimate visual tone — avoid cold blues, neon accents, or sterile white backgrounds.
- Do keep the file under 1000 lines. If approaching that, refactor for conciseness rather than splitting files.
- Do test both light and dark themes when changing any colors or UI elements.
