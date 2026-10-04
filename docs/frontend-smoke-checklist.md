# Frontend smoke checklist

Run before and after each phase of the frontend split. Do it once in **dark** and
once in **light**, with the browser console open — any error or CSP violation is a fail.

Setup: `npm start`, open http://localhost:3000, hard-reload (Ctrl+Shift+R).

## Boot
- [ ] Page loads, no console errors, no CSP violations in the console
- [ ] Network tab: no failed requests (fonts, JS, CSS)
- [ ] Old state survives: set `localStorage.exxk_theme = "light"` (delete `sanctum_theme`),
      reload → theme is light and `sanctum_theme` now exists

## Board
- [ ] Posts render grouped under month headings; each row shows category · date ·
      read time, title, excerpt, tags and an 88px thumbnail (when media exists)
- [ ] Category tabs show counts and scroll sideways; a tab filters; "all" resets; URL hash updates
- [ ] `/ search the archive` filters as you type; clearing restores the list
- [ ] Tag chip click filters by tag; a "#tag ✕" pill sits in the search row while the filter is on; ✕ clears it
- [ ] "Load more" appends the next page under the right month heading (if >1 page)
- [ ] Empty list shows "no matches" (search/tag active) or "nothing here yet"
- [ ] Footer "sanctum" link opens `#/admin`
- [ ] Reloading a filtered URL (`#/?category=…&q=…`) restores the filter

## Post view
- [ ] Open a post from the board; markdown renders (bold, links, lists)
- [ ] Image / audio / video media display and play
- [ ] Reactions toggle and persist across reload
- [ ] Direct load of `#/post/<id>` works; bad id shows an error, not a blank page
- [ ] Back to board works

## Admin
- [ ] `#/admin` shows login; wrong token is rejected; correct token opens panel
- [ ] Post list shows published / draft / scheduled badges
- [ ] Create post (title, category, content, tags) → appears on board
- [ ] Upload an image → thumbnail shows; remove it works
- [ ] Edit an existing post (incl. legacy media) → changes saved
- [ ] Save as draft and as scheduled → hidden from public board
- [ ] Delete shows the confirm dialog; cancel keeps the post; confirm removes it
- [ ] Logout clears the session (`sessionStorage.sanctum_admin_token` gone)

## Ambient modes
- [ ] Theme toggle switches and persists
- [ ] Sun mode on/off; previous theme restored (`sanctum_sun`, `sanctum_sun_prev`)
- [ ] Drizzle HUD opens; density/color changes apply and persist (`sanctum_drizzle`)

## Tip jar (only if Stripe is configured)
- [ ] Pill opens the sheet; amount selection → confirm stage → back/close work
- [ ] Return from checkout (`#/tip/thanks?s=…`) verifies and scrubs the URL

## Responsive
- [ ] Check at ~360px and ~1280px: no horizontal scroll, controls usable
