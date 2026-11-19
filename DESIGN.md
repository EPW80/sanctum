# sanctum — Index

The primary reference is **1a Index** in `design_handoff_sanctum_redesign/Sanctum Mockups.dc.html` and its README. The HTML is a reference, not a runtime dependency. The application keeps its vanilla JS modules, plain CSS, hash routing and single audio element. The other two visual directions are not implemented.

## Tokens and assets

| Role | Value |
| --- | --- |
| Paper / secondary paper | `#f6f4ee` / `#efece4` |
| Ink / secondary text | `#1d1b17` / `#6b665c` |
| Rust / small accent text | `#c4553f` / `#a84230` |
| Accessible rust button fill | `#c1533e` with white labels |
| Accent on dark | `#e06a50` (progress), `#e88a72` (text/focus) |
| Rules / chip borders | `#d8d3c6` / `#c9c3b5` |
| Typeface | Self-hosted IBM Plex Mono 400/500/600 and italic 400 |
| Maximum content width | 1180px |
| Horizontal gutters | 40px desktop, 20px below 800px |
| Corners / shadows | Square / none |

The small adjustment to rust button fills gives normal-size white labels AA contrast. Interface copy is lowercase; authored titles, content, filenames and names retain their original case. Unicode glyphs replace icon libraries. Existing artwork remains authoritative; missing artwork uses local CSS stripes. The warm paper palette is fixed regardless of OS or stored appearance preferences.

## Layout and behavior

- Public navigation: wordmark, discover/tracks/archive, expandable track search, optional tip, and owner-only upload. The admin header uses an inverted palette and its own navigation.
- Discover: ruled split hero with latest real release, 400px artwork column, and up to six recent releases in compact numbered rows.
- Tracks: ruled rows, actual category filters, newest/oldest ordering, collection totals and views. Searches retain relevance ordering. Row numbers indicate positions in the displayed collection, not permanent release identifiers.
- Archive: sticky year rail, UTC month/day grouping and dotted list rules. It includes every public post and track, retaining search, category/tag filters and load more.
- Details: 260px artwork, 44px title, inline audio controls, markdown liner notes, existing reactions, tags, sharing and conditional tips. Multiple audio attachments and mixed-media posts remain available.
- Player: fixed ink bar, track identity on the left, transport/progress in the center, volume and Next up on the right. Only explicit play actions start audio; navigation never replaces the captured queue.
- Next up: 340px drawer reserving content space at wide widths; overlay at narrower widths. Upcoming tracks support drag, up/down buttons, removal and shift-click removal. The current item cannot be removed or reordered; playback stops at the end.
- Admin: ruled posts table, UTC analytics with segmented date ranges, and a two-column editor with publish controls and the optional assistant in a paper sidebar. Saves remain explicit, with truthful saved/unsaved/saving status and a local timezone label on scheduling.
- Stats show recorded views and reactions. Ninety days use 45 visual buckets; the accessible daily table retains all 90 days. There are no fabricated tips, play counts or historical comparisons.
- Tips use three square modal stages and only show thanks after server verification. Existing Stripe checkout and AI review/publish contracts remain intact.

## Responsive and accessibility

Below 800px, hero/detail/editor columns stack, the archive rail becomes an inline filter area, and secondary track columns disappear. The compact player shows identity, play/pause and queue. Opening Next up also exposes seek, previous/next and mute on phones; volume follows device controls.

Keep the skip link, accent focus outlines, native range inputs and radios, reduced-motion support, modal focus containment/background inertness, and error recovery. Player height is measured so content and the queue clear expanded controls and playback errors. No external font/script requests or relaxed CSP are needed.

## Browsing data

`GET /api/posts` adds UTC `year` and `sort=newest|oldest`; existing callers keep newest-first pagination. `GET /api/posts/summary` returns public matching counts, known audio duration, unknown-duration counts, and year/category facets, excluding pagination. Facets ignore their own selected filter. Summaries stay public even for authenticated owners. No schema migration is required.

Browser tests cover the existing publishing/playback workflows and the new filters, queue editing, modal stages and responsive layouts. Reference captures at 360px, 800px and 1180px complement the desktop/mobile regression baselines.
