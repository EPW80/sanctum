# Frontend smoke checklist

Run before and after each phase of the frontend split. Do it once in **dark**,
once in **light** and once in **moon**, with the browser console open — any error
or CSP violation is a fail.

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
- [ ] Sticky top bar; "← board" back button returns to the board, also on a direct
      `#/post/<id>` load; a bad id shows "post not found", not a blank page
- [ ] Meta row reads category · date · read time · views, plus "edited" once updated
- [ ] Markdown renders: headings, bold/italic, links (new tab), lists, blockquotes, code
- [ ] Images sit in a bare figure; video keeps its native controls
- [ ] Audio card: round button toggles play/pause, the thin bar tracks position, dragging
      it seeks, the mono clock shows duration, and a second track stops the first
- [ ] A track that fails to load disarms its controls instead of hanging
- [ ] Reaction pills fill on click, the count corrects itself from the server, and the
      filled state survives a reload; a failed request rolls the pill back
- [ ] Tag chips route to the board filtered by that tag, with the category filter cleared
- [ ] Older / newer cards link to the neighbouring public posts and show their titles;
      the oldest post shows no "older" card, the newest no "newer" card
- [ ] Admin previewing a draft or future-scheduled post sees the "not publicly visible" banner

## Admin
- [ ] `#/admin` shows the login card (no "log out" pill yet); a wrong token shows
      "invalid token", which clears as you type; the correct token opens the panel
- [ ] Post list: status dot per row (green published, hollow draft, tinted scheduled);
      meta reads "category · date", "category · draft · date" or "category · goes live …"
- [ ] Filter tabs all / published / drafts / scheduled show counts and filter the rows
      (counts cover every post, not just the first page)
- [ ] "+ new post" and edit (button or title) swap the list for the full compose view;
      "← posts" returns to the list
- [ ] Save label follows the status select: publish / save (editing a live post) /
      save draft / schedule; "schedule" shows the "goes live" row
- [ ] Saving empty → "title is required" / "content is required" / "pick a valid publish
      date/time"; the message clears as soon as any field is edited
- [ ] write / preview toggle: preview renders the markdown (headings, quotes, lists)
- [ ] Upload an image → 72px tile shows and the counter reads n/10; ✕ removes it;
      at 10 the "+ media" tile disappears
- [ ] Create post (title, category, content, `#tags`) → appears on board, tags without "#"
- [ ] Edit an existing post (incl. legacy media) → changes saved
- [ ] Save as draft and as scheduled → hidden from public board
- [ ] Delete (row or "delete this post" in compose) shows the confirm card: "Delete this
      post?", the saved title in italic quotes, "keep it" focused and a solid "delete"
- [ ] "keep it", Escape and a click on the blurred backdrop all cancel; a click inside
      the card doesn't; confirm removes the post and, from compose, returns to the list
- [ ] "log out" clears the session (`sessionStorage.sanctum_admin_token` gone)

## AI authoring (only when configured)

- [ ] Writing assistant drafts an idea using archive sources and fills the editor as a draft
- [ ] Source links and exact quotes are visible; usage and evaluation issues are readable
- [ ] Edits require rechecking before publish/schedule; draft saving stays available
- [ ] Existing text requires replacement confirmation; typing during inference is preserved
- [ ] Recent drafts restores saved runs; provider failures leave current text intact
- [ ] Logout clears assistant results; checks work at 360px/1280px in light/dark/moon

## Ambient modes
- [ ] Theme toggle switches and persists
- [ ] Sun mode on/off; previous theme restored (`sanctum_sun`, `sanctum_sun_prev`)
- [ ] Moon mode on/off; previous theme restored (`sanctum_theme` = `moon`, `sanctum_moon_prev`)
- [ ] Moon sky: the pinned 3D renderer loads only after switching to moon, with
      phase-accurate lighting, stars, glow, shooting star and pointer parallax;
      HUD reads "moon · <phase> · NN% lit"
- [ ] Block WebGL or its module request: a phase-accurate 2D pixel moon appears
      and the moon palette stays active
- [ ] With reduced motion on, moon uses the still 2D canvas; drizzle and sun
      draw once instead of running animation loops
- [ ] Only one of drizzle / sun / moon runs at a time: sun from moon hides the sky and sun
      off brings moon back; the theme toggle from moon ends it; switching tabs pauses it
- [ ] Drizzle HUD opens; density/color changes apply and persist (`sanctum_drizzle`)

## Tip jar (only if Stripe is configured)
- [ ] Pill opens the sheet; amount selection → confirm stage → back/close work
- [ ] Return from checkout (`#/tip/thanks?s=…`) verifies and scrubs the URL

## Responsive
- [ ] Check at ~360px and ~1280px: no horizontal scroll, controls usable

## Analytics
- [ ] Anonymous board load records one pageview; filters/search/load-more add none
- [ ] Opening a public post and returning to the board add one view each; bad IDs add none
- [ ] Admin browsing and unpublished previews add no analytics activity
- [ ] Stats opens after login; 7/30/90-day ranges show UTC dates and matching daily totals
- [ ] Daily totals is keyboard-accessible; rankings and reaction totals render
- [ ] Empty, disabled, failure, and retry states work; collection failures leave content usable
- [ ] Logout clears dashboard data; rapid navigation/range changes ignore stale responses
- [ ] Stats is usable at 360px and 1280px in light/dark/moon, without horizontal scrolling
