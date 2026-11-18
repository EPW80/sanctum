# sanctum music interface

## Reference and adaptation

Reference: [SoundCloud](https://soundcloud.com/), retrieved through Firecrawl on November 15, 2026. The full-page desktop capture at 1440×1000 was visually inspected. It showed a dark homepage, an artist-led hero, prominent search and upload actions, artwork discovery cards, and a fixed bottom playback bar. The page content also exposed Home, Feed, Library and queue controls. A desktop capture does not establish mobile behavior.

Firecrawl identified Söhne typography, a four-pixel spacing unit and small control radii. Its automated branding palette included blue link colors from the dark page. Those values are evidence about that capture, rather than a specification for sanctum.

The requested implementation is a light adaptation with orange accents. Its layout, responsive behavior and token values below are deliberate local choices. Keep sanctum branding, original interface copy and owner-provided artwork; do not copy SoundCloud's logo, artists, track catalog or marketing photographs.

[Inspected Firecrawl reference capture](docs/soundcloud-reference.png) (the reference is dark; the implementation below is a fixed light adaptation).

## Tokens

| Role | Value |
| --- | --- |
| Page background | `#f5f5f5` |
| Content surfaces | `#ffffff` |
| Navigation | `#202020` |
| Primary text | `#222222` |
| Secondary text | `#626262` |
| Playback/button accent | `#ff5500`, with dark button labels |
| Accessible orange text/focus | `#b83d00` |
| Soft accent surface | `#fff0e8` |
| Border | `#e2e2e2` |
| Error / success | `#b83226` / `#167344` |
| Typeface | Self-hosted Manrope, with system sans-serif fallback |
| Content maximum | 1240px music shell; 880px Archive/article; 780px admin |

Use semantic CSS custom properties for component colors. The illustration-only vinyl grooves and artwork placeholders have their own decorative colors. There is one light palette and no appearance preference or operating-system theme override.

## Components and layout

- Sticky dark navigation: sanctum wordmark, Discover/Tracks/Archive, track search, Tip (only when Stripe is configured; coin-only on small screens) and Upload. On small screens, section links occupy a second row.
- Discover: a two-column editorial hero, newest release, six recent-upload cards, upload invitation and footer. Mobile stacks and shortens the hero.
- Track cards: square cover, visible circular play button, linked title, artist, first tag and duration. CSS artwork placeholders cover missing images without external requests.
- Track detail: cover, artist, title, copy-link action, shared-player controls, optional real waveform, description, reactions and tags.
- Persistent player: transport, seek/time, volume/mute, current recording and queue. Mobile uses a compact metadata/transport row and a full-width seek row; mute remains available in the app, while volume uses native device controls.
- Queue: an anchored, scrollable panel with selected-track state and Escape-to-close keyboard behavior.
- Archive and admin: preserve existing capabilities and data, restyled with the fixed palette and sans-serif typography.

## Assets, motion and accessibility

Artwork comes from existing GridFS URLs or legacy inline media. New unsaved file previews use browser-local blob URLs, revoked when removed or when the editor closes. The fallback vinyl illustration and artwork placeholders are CSS, not invented release artwork.

Never autoplay on page load. Keep one shared audio element outside routed views. Waveform extraction is optional and limited to files up to 32 MB to bound decoded-audio memory; larger or unsupported files retain a seek slider. Playback remains independent of extraction.

Preserve visible focus, reduced-motion support, descriptive play labels, status messages, modal focus management and page space below content for the fixed player. Test at 360px and 1280px. Linux/Chromium screenshots in the UI suite document the implementation; they are not claims of pixel-perfect SoundCloud reproduction.
