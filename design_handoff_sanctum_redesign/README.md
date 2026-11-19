# Handoff: sanctum redesign

## Overview
A redesign of **sanctum** (https://sanctumbuild.up.railway.app/), a personal site for publishing original music with short markdown writeups. It has a public side (Discover, Tracks, Track detail, Archive, a persistent player with a Next up queue, and a tip jar) and an admin side (Stats, Posts, New post/Upload with a writing assistant).

The mockup file contains three visual directions:
- **1a Index** (light): the most complete, with all 8 screens. **Use this as the primary spec.**
- **1b Listening room** (dark): 4 screens (Discover, Tracks grid, Upload, Stats). Use it as an alternate theme or a dark mode.
- **1c Shrine** (light, centered): 3 screens (Discover, Archive, Tip sheet). Exploratory only.

The final direction hasn't been chosen. Confirm with the designer before building 1b or 1c.

## About the Design Files
The files in this bundle are **design references created in HTML**. They are prototypes that show the intended look and behavior, not production code to copy. Recreate the designs in the target codebase's existing environment (React, Vue, Svelte, etc.) using its own patterns and libraries. If there is no environment yet, pick the framework that best fits the project; a small SPA with hash routing like today's (`#/`, `#/tracks`, `#/archive`, `#/admin`, `#/admin/upload`) is fine.

To view the mockups, open `Sanctum Mockups.dc.html` in a browser; it needs `support.js` in the same folder. The page is a pan/zoom canvas with each direction in a labeled column. Screen captions (`01 · discover…`) mark each artboard.

## Fidelity
**High-fidelity** for colors, type, spacing and layout. Build pixel-close at the desktop width of 1180px. The following are **placeholders**: cover art (striped blocks), track titles, dates, play counts and stats numbers. No mobile layouts were designed; see Responsive notes below.

---

## Design Tokens

### Typography
- **One family only: IBM Plex Mono** (Google Fonts, weights 400/500/600, plus italic 400). Fallback: `ui-monospace, Menlo, monospace`.
- All UI copy is **lowercase**, except the small uppercase eyebrow labels in 1b and 1c.
- Use unicode glyphs instead of an icon set: `▥` logo, `⌕` search, `◖))` volume, `☷` queue, `▶` / `▮▮` play/pause, `◀▏` / `▏▶` prev/next, `↑` upload, `✕` close, `♥ ✦ ☾` reactions, `⋮⋮` drag handle, `✎` assistant, `●`/`○` active/radio.

| Role | Size / weight / line-height / tracking |
|---|---|
| Display (Discover hero) | 68px / 500 / 1.0 / -0.05em |
| H1 page title | 48px / 500 / — / -0.05em |
| Track detail title | 44px / 500 / 1.05 / -0.05em |
| Stats title | 40px / 500 / -0.05em |
| KPI value | 36px / 500 / -0.04em |
| Modal title | 24px / 500 / -0.04em |
| Upload drop headline | 20px / 500 / -0.03em |
| List title (Discover rows) | 16px / 500 |
| List title (Tracks rows) | 15px / 500 |
| Body (lede) | 15px / 400 / 1.65 |
| Body (post writeup) | 14px / 400 / 1.75 |
| UI / nav / row meta | 13px / 400 |
| Small meta | 12px |
| Micro (hints, column headers) | 11px; column headers add letter-spacing 0.06em |
| Section label | 13px / 500 / 0.06em |

### Colors: 1a Index (light)
| Token | Hex | Use |
|---|---|---|
| paper | `#f6f4ee` | page background |
| paper-2 | `#efece4` | side panels, drop zone, highlighted row (`#efe9e0`) |
| ink | `#1d1b17` | text, 1px rules, player bar, primary dark buttons |
| ink-2 | `#33302a` / `#4a463e` | body copy |
| muted | `#6b665c` | meta text |
| faint | `#8a8476` | row numbers, hints |
| rule | `#d8d3c6` | row dividers |
| rule-2 | `#c9c3b5` | chip borders, dotted leaders |
| placeholder stripes | `#e6e2d8` / `#efece4` | cover placeholders |
| **accent** | `#c4553f` | primary CTA, active nav dot, progress fill, markdown syntax |
| accent-on-dark | `#e06a50` | accent text and progress on the ink player bar |
| success | `#5a7a5c` | "published" status |
| modal backdrop | `#d9d6cd` | |

### Colors: 1b Listening room (dark)
| Token | Hex |
|---|---|
| bg | `#121110` |
| surface | `#1a1918` |
| surface-2 | `#1e1c1a` |
| rule | `#2a2724` / `#2e2b28` |
| border | `#3a3632` |
| text | `#ebe7de` |
| muted | `#a39d90` |
| faint | `#7d776c` / `#8f897d` |
| accent (fills) | `#c4553f` |
| accent (text/lines) | `#e88a72` |

### Colors: 1c Shrine (light)
bg `#ebe8e1`, text `#22201c`, muted `#6e695f`, rules `#c9c3b5`, leaders `#a8a296`, accent `#c4553f`.

### Spacing, radius, shadow
- Page gutters: **40px** horizontal (1a/1c), **36px** (1b). Header padding is 20px vertical.
- Spacing steps used: 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 56.
- **Radius: 0 everywhere** (square corners are part of the look). The exceptions are 1c, which uses circles for the cover, the play button and the tip amounts, plus 50% radius on small knobs.
- **Borders**: 1px solid ink for structural rules and boxes; 1px `#d8d3c6` for row dividers; 1px dashed ink for the upload drop zone.
- **Shadows**: none in 1a and 1b. 1c's tip sheet uses `0 20px 60px rgba(0,0,0,.12)`; 1c's cover ring uses `0 0 0 14px bg, 0 0 0 15px #c4553f`.

---

## Screens (1a Index, primary)

### Global header (all public screens)
- A flex row, space-between, padding `20px 40px`, with a 1px ink bottom border.
- Left: `▥ sanctum` (15px/600), then a 40px gap, then nav (`discover`, `tracks`, `archive`; 13px, 24px gap). The active item is accent-colored and prefixed with `● `.
- Right (20px gap, 13px): `⌕`, `tip` (opens the tip jar), and `↑ upload` as an outline button (1px ink border, padding 6px 12px). The upload button is only shown when logged in as admin.

### Persistent player bar (all public screens, fixed to the bottom)
- Ink background `#1d1b17`, paper text, 12px, padding `14px 40px`.
- Grid columns `260px | 1fr | 200px`, 24px gap.
- Left: a 36×36 cover thumbnail, then the title, with the artist below in `#a39d8f`.
- Center: `◀▏`, play/pause (14px), `▏▶`, elapsed time, the progress track (2px high, `#4a463d`, filled with `#e06a50`), then the duration.
- Right: `◖))` volume and `☷ next up`. The queue toggle turns accent-colored while the drawer is open.

### 01 Discover
- **Hero**: grid `1fr | 400px`, with a 1px ink rule between the columns and below the hero.
  - Left (padding `56px 40px 44px`): eyebrow `latest · nov 14 · № 24` (12px, muted, 0.06em). Headline `find your next<br>favorite_`, where the trailing `_` is in the accent color like a cursor. Lede (15px/1.65, max-width 500px) "made here. heard everywhere. new sketches, finished songs, and the notes behind them." Two buttons with a 12px gap: the primary `▶ play latest` (accent bg, white text, 12px 18px padding, 500 weight) and the secondary `browse tracks →` (1px ink outline).
  - Right (padding 24px): a square cover, then a row with the title on the left and the duration on the right.
- **Recent list**: header row with `recent — 06` and `all tracks →`. Each row is a grid `40px | 44px | 1fr | 140px | 70px | 30px` with a 16px gap, 12px vertical padding and a 1px `#d8d3c6` top border. Columns: number, 44px thumbnail, title (16/500) with tag (11px, muted) below, date, length, `▶`.

### 02 Tracks
- Header: `tracks` (48px) and the meta line `24 releases · 1h 31m total`.
- Right side: filter chips (`all` active as ink fill; `finished`, `sketches`, `live` outlined `#c9c3b5`, padding 6px 12px) and the sort control `newest ▾`.
- Column headers (11px, faint, uppercase spacing): `# · title · released · plays · length`.
- Rows use the grid `40px | 1fr | 140px | 90px | 70px | 30px`, baseline-aligned, 14px vertical padding. Title is 15/500 with the tag inline after it.
- **The playing row** gets background `#efe9e0`, and its number is replaced by an accent `▶` (or `▮▮` while playing).

### 03 Track detail + Next up drawer
- Grid `1fr | 340px`.
- **Main column** (padding `36px 40px 48px`, 28px vertical gap):
  - `← tracks` back link.
  - A grid with a 260px cover and the meta block (`№ 24 · finished · nov 14, 2026`, title at 44px). Below that is the inline player: a 44px square accent play button, elapsed time, a 2px progress bar (ink on `#d8d3c6`), and the duration.
  - The markdown writeup (max-width 620px, 14/1.75) sits under a 1px top rule. Rendering rules: `##` headings at 14/600; blockquotes get a 2px accent left border, 16px left padding and muted text.
  - Reactions are chips (`♥ 41`, `✦ 12`, `☾ 9`) with a `#c9c3b5` border, 7px 12px padding, toggleable. At the right end is an accent link: `put a coin in the jar →`.
- **Next up drawer**: background `#efece4`, 1px ink left border, padding 24px.
  - Header: `☷ next up` with `✕` to close.
  - A `now playing` label, then the current track row on an ink background with an accent `▶`.
  - A `queued · auto from tracks` label, then the queued rows (`⋮⋮` handle, title, length).
  - Hint text: `drag to reorder · shift-click to remove`.
  - The drawer opens from the player bar's `☷`. On narrower screens it should overlay the content.

### 04 Archive
- Grid `200px | 1fr`, 40px gap.
- **Left rail** (sticky): `archive` title, then year filters (`● 2026 · 18` active in accent, `○ 2025 · 6`), then the note "everything, in order. posts and tracks."
- **Right column**: one block per month. Each block has a 1px ink top rule and a grid of `110px` month label (13/600) plus a list.
  - Items use the grid `44px day | 1fr title | 80px kind (track/post) | 60px length`, 8px padding, with a dotted `#c9c3b5` bottom border.

### 05 Admin: Stats + Posts
- **Admin header** is inverted (ink background). Left: breadcrumb `▥ sanctum / admin`. Right: `● stats` (accent), `posts`, `+ new upload` (accent button), `log out`.
- **Login state** (not mocked; from the existing site): "Paste your token to write." with a token field and an `enter` button. Style it like the title/artist fields (underline input, ink button).
- Title `stats` (40px), with the description in 11px muted: "utc calendar days, including today. recorded views and reactions, not unique visitors."
- **Range control**: a segmented control in a 1px ink box with `last 7 days | last 30 days | last 90 days`. The active segment is ink-filled.
- **KPI strip**: 3 equal cells in one ink-bordered box: views, reactions, tips. Each has the label (11px), the value (36/500) and a delta line in the accent color.
- **Bar chart**: directly under the KPI strip, sharing its border, 140px tall. There is one bar per UTC day for 7 and 30 days; for 90 days, bucket the data into 45 bars. Bars are ink, gap 3px; **today's bar is accent**. Axis labels are `N days ago` and `today` (10px).
- **Posts table**: columns `title | status | views | reactions | edit →`. Status colors: published `#5a7a5c`, draft `#8a8476`, scheduled `#c4553f`. A sort control sits at the top right.
- Empty and error states (not mocked): "History begins when tracking is enabled." and a `retry` link.

### 06 Admin: New post / Upload
- The ink header shows the breadcrumb `▥ sanctum / posts / new post` and an autosave status (`saved 12s ago`).
- Grid `1fr | 320px`; the right column has background `#efece4` with a 1px ink rule between the columns.
- **Main column**:
  - **Drop zone** (1px dashed ink, `#efece4`, padding 28px): a 120px "+ cover / optional" tile, the headline "your next release starts here.", the hint "drop audio up to 100 mb · wav, flac, mp3", and two buttons: `choose audio` (ink) and `add cover` (outline).
  - **Upload progress**: a filename line with `68% · 41 / 60 mb · cancel`, and a 4px bar (accent on `#d8d3c6`).
  - **Fields**: title (2fr) and artist (1fr) as underline inputs with an 11px label above and 20px value text.
  - **Markdown editor**: a 1px ink box. The tab row has `write` (active, 600) and `preview`, plus the syntax hint `## heading · > quote · - list · **bold** · *italic*`. The body is 13/1.8, min-height 160px. Markdown syntax characters are tinted with the accent.
  - `delete this post` link (faint). It opens a confirm dialog: "delete this post?" with `keep it` / `delete`.
- **Side column**:
  - **Publish**: radio buttons for `publish now`, `save as draft` and `schedule` (`●` selected with an ink border; `○` unselected with a `#c9c3b5` border). Choosing schedule reveals a dashed box, `goes live · nov 21, 09:00 utc`, which should be a datetime picker. The primary button label changes with the mode: `publish →`, `save draft` or `schedule →`.
  - **Writing assistant**: title `✎ writing assistant` and the description "draft from an idea, using published posts for tone. review the text before publishing." Chips: `draft an idea`, `check current text`, `recent drafts`. The prompt input reads "what would you like to write?" with an ink `↑` send button.

### 07 Tip jar (modal, 3 steps)
Each step is a 1px ink card with 28px padding and a step label `tip jar · n/3` plus `✕`.
1. **Choose**: "keep the music going", then "sanctum is free to explore. if something here moved you, you can put a coin in the jar." Three amount buttons ($1/$3/$5, 18/500, 18px vertical padding); the selected one is ink-filled. Below them: "one-time. not a subscription, not a membership — nothing changes about what you can read." The footer has `maybe another day` and `tip $N →`.
2. **Confirm**: "confirm your tip", then the row `tip to sanctum · change` with the amount at 40px, between two ink rules. Below: "charged once, today. you'll finish on stripe's secure page — your card details never reach this site." The accent button is `continue to checkout ↗` and redirects to Stripe Checkout.
3. **Thanks** (ink card): an accent `♪`, "thank you, truly.", "a receipt is on its way. nothing else will be charged.", and the outline button `◖)) back to listening`. Show this on return from Stripe success.

---

## Alternate directions (summary)
**1b Listening room** (dark):
- Nav is a segmented pill row (square corners; the active item is inverted).
- Discover hero: a 420px cover, the title at 64px, a 64px square accent play button, and a 64-bar waveform (played bars `#e88a72`, unplayed `#3a3632`).
- `☷ next up` is shown as a 6-column cover grid.
- A tip strip sits in the footer.
- Tracks is shown as a 4-column cover grid; the playing cover gets a 2px accent outline.
- Upload uses a square drop zone on the left with the title, editor and assistant on the right.
- Stats uses a large headline number (`N plays`) and a 180px chart, with top posts as cards.

**1c Shrine**:
- The wordmark is centered and letter-spaced (`S A N C T U M`).
- Discover shows one release per page with `← № 23 / № 24 / № 25 →` paging, a circular 340px cover with an accent ring, a centered player, and a thin scrubber with a 9px knob.
- Below that, two columns: "earlier" (a list with dotted leaders) and the tip jar.
- Archive is a centered list with `— month —` dividers.
- The tip jar is a single sheet with circular 72px amount buttons.

## Interactions & Behavior
- **Playback** is global and keeps playing across route changes; the player bar persists. Clicking any row's `▶` plays that track and fills the queue with the following tracks in list order.
- **Hover**: links and buttons drop to opacity 0.7. Rows should get a `#efece4` background on hover (not mocked; suggested).
- **Focus**: a 2px accent outline with 2px offset on all interactive elements. Keep the existing "skip to content" link.
- **Transitions** are suggested, not mocked:
  - Next up drawer slides in from the right over 200ms (ease-out).
  - Tip jar steps cross-fade over 150ms.
  - Progress bars use a linear width transition.
- **Upload**:
  - Validate audio type and a 100 MB limit, and show the error inline under the drop zone.
  - Cover is optional.
  - Cancel aborts the upload.
- **Stats range** changes refetch the data.
- **Tip**: the amount persists between step 1 and step 2; `change` returns to step 1.

## State Management
- `player`: `{ queue: Track[], index, playing, position, volume }` (global).
- `ui`: `{ nextUpOpen, tipStep: null|'choose'|'confirm'|'thanks', tipAmount: 1|3|5 }`.
- `admin`: `{ token, statsRange: 7|30|90, draft: { title, artist, body, audioFile, coverFile, uploadProgress, publishMode: 'now'|'draft'|'schedule', scheduledAt } }`.
- **Data**:
  - `Track { id, number, title, artist, tag, releasedAt, durationSec, plays, coverUrl, audioUrl, bodyMarkdown, reactions }`
  - Stats: daily `{ date, views, reactions }`.
  - Posts list with status.

## Responsive
Only desktop at 1180px was designed. Suggested behavior below about 800px:
- Hero grids stack to a single column.
- Track rows hide the released and plays columns.
- The Next up drawer becomes a full-height sheet.
- The player bar collapses to thumbnail, title and play/pause.

## Assets
- No image assets. Cover art is placeholder stripes (`repeating-linear-gradient(135deg, …)`); replace it with real artwork.
- Glyphs are plain unicode (see Typography).
- Font: IBM Plex Mono from Google Fonts.

## Files
- `Sanctum Mockups.dc.html`: all three directions (1a, 1b, 1c) with live interactions (play/pause, stats range, tip amount, publish mode).
- `support.js`: the runtime needed to open the mockup file locally.
