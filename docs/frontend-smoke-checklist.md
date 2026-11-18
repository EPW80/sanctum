# Frontend smoke checklist

Run with the browser console open at 360px and 1280px. Console errors, failed local assets, CSP violations and horizontal overflow are failures. Start with `npm start` and the configured local port.

## Fixed appearance and compatibility

- [ ] Reload with stored light/dark/moon, sun and drizzle preferences and an OS dark preference: the same light interface appears with no appearance controls or canvas effects.
- [ ] Legacy reaction flags and live admin sessions still migrate to the sanctum storage namespace.
- [ ] No theme, ambient or three.js files are requested.
- [ ] Old filtered root links and `#/post/:id` links remain usable; every previous post is accessible from Archive.

## Discover and Tracks

- [ ] Discover shows the newest audio release and up to six recent recordings. With no recordings it offers a first upload without invented tracks or statistics.
- [ ] Tracks shows only audio posts, regardless of category. Global search filters tracks; clearing it restores the collection.
- [ ] Pagination adds recordings. Search, filter and pagination failures show recovery controls rather than empty success states.
- [ ] Missing artwork uses a local placeholder. Missing duration stays `--:--` until the selected recording loads.
- [ ] Back from a track restores the originating collection, loaded pages and scroll position.

## Shared playback

- [ ] Loading a page never starts playback. A play click or keyboard activation starts one recording and synchronizes the card, detail and bottom-bar controls.
- [ ] Navigation through Discover, Tracks, Archive and admin never interrupts playback. Search and load-more do not replace the current queue.
- [ ] Seek, elapsed/duration, previous/next and queue selection work. Desktop volume/mute and mobile mute work; mobile volume uses device controls.
- [ ] Queue opens with focus on Close, marks the current recording and closes with Escape. The final recording stops without wrapping.
- [ ] Unsupported or unavailable audio reports a usable retry/choose-another message. Buffering feedback clears when playback resumes.
- [ ] Existing posts with multiple audio attachments expose every recording and only one plays at a time.
- [ ] Copy-link succeeds or explains that the page address can be copied manually.

## Archive and post details

- [ ] Category counts, tags, full-text search, month grouping, load-more and old bookmarked filters still work.
- [ ] Markdown, images and video render correctly. Draft/scheduled previews are labeled and remain hidden from anonymous listings.
- [ ] Reactions persist, failed reactions roll back, and older/newer links work.

## Upload and administration

- [ ] Upload opens login when anonymous and the editor after authentication. Wrong tokens fail clearly.
- [ ] Save a track with title, artist, audio and empty description. It appears in Tracks with the chosen metadata.
- [ ] Add a cover; supported audio up to 32 MB may produce a real waveform. Larger recordings remain playable with the seek slider.
- [ ] Test audio at 100 MB and above it, and artwork at 12 MB and above it. Invalid types and excess attachments are rejected.
- [ ] Progress and cancellation work; a failed/cancelled upload preserves the selected files for retry. Form fields cannot change during saving.
- [ ] Leaving during an active upload explains that it must be cancelled first. Other unsaved edits still require discard confirmation.
- [ ] Edit existing multi-attachment and legacy-inline-media posts. Removing/replacing files works; failed replacement preserves the saved file.
- [ ] Drafts and scheduling work. Delete confirmation focuses Keep, traps focus, and restores it on cancellation.
- [ ] Authentication, logout, Ctrl/Cmd+S, markdown preview and optional AI drafting/evaluation/recovery still work.

## Analytics, tips and release

- [ ] Successful collection/detail visits record pageviews, while searches, pagination, failures and admin browsing do not add views.
- [ ] Stats ranges, empty/disabled/error states and logout clearing work. View totals are labeled views, never plays.
- [ ] If enabled, the Tip button appears in the top navigation on Discover, Tracks, track detail and Archive (coin-only at mobile width), and the Stripe return flow still works.
- [ ] Verify RSS and `/health`.
- [ ] Before production release, upload a near-limit recording through the actual proxy and verify seeking and playback on a physical mobile browser.

Automated checks: `npm test` requires local MongoDB; `npm run test:ui` uses deterministic browser fixtures without MongoDB. Visual baselines use pinned Linux/Chromium as described in README.
