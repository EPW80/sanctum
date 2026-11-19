import { api } from "./api.js";
import { escHtml, escAttr, clockTime } from "./utils.js";
import { tracksForPost } from "./music-data.js";
import { bindTrackControls } from "./player.js";
import { isCurrentNavigation, trackPageview } from "./analytics.js";
import { CATEGORIES } from "./config.js";
import { getToken } from "./auth.js";

let posts = [], cursor = null, offset = null, more = false, loading = false, failed = false, summary = null;
let version = 0, currentQuery = "", currentKind = "discover", filters = {};
const root = () => document.getElementById("music-content");
const releaseDate = (date) => new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).toLowerCase();

export function artworkHtml(track, cls = "") {
  return track?.artwork
    ? `<img class="${cls}" src="${escAttr(track.artwork)}" alt="" loading="lazy" />`
    : `<span class="art-placeholder ${cls}" aria-hidden="true"></span>`;
}

function collectionHash(change = {}) {
  const values = { q: currentQuery, ...filters, ...change };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value && !(key === "sort" && value === "newest")) params.set(key, value);
  return `#/tracks${params.size ? `?${params}` : ""}`;
}

function row(post, i, recent) {
  const track = tracksForPost(post)[0];
  if (!track) return "";
  return `<article class="track-card" data-row-track="${escAttr(track.key)}">
    <span class="track-number" data-row-number="${i + 1}">${String(i + 1).padStart(2, "0")}</span>
    ${recent ? `<a class="track-cover" href="#/post/${escAttr(post.postId)}" tabindex="-1" aria-hidden="true">${artworkHtml(track)}</a>` : ""}
    <div><a class="track-title" href="#/post/${escAttr(post.postId)}">${escHtml(post.title)}</a><span class="track-artist">${escHtml(post.tags?.[0] || post.category)} · ${escHtml(track.artist)}</span></div>
    <span class="track-date">${releaseDate(post.createdAt)}</span>${recent ? "" : `<span class="track-views">${Number(post.viewCount || 0).toLocaleString("en-US")}</span>`}<span class="track-length" data-time-track="${escAttr(track.key)}">${clockTime(track.duration)}</span><button class="track-play" type="button" data-track="${escAttr(track.key)}" aria-label="Play ${escAttr(track.title)}">▶</button>
  </article>`;
}

function controls() {
  const categories = CATEGORIES.filter((c) => summary?.categories?.[c] || filters.category === c);
  return `<div class="track-filters" aria-label="Filter tracks by category"><a href="${escAttr(collectionHash({ category: null }))}" class="${!filters.category ? "active" : ""}" ${!filters.category ? 'aria-current="true"' : ""}>all</a>${categories.map((c) => `<a href="${escAttr(collectionHash({ category: c }))}" class="${filters.category === c ? "active" : ""}" ${filters.category === c ? 'aria-current="true"' : ""}>${escHtml(c)}</a>`).join("")}
    ${currentQuery ? '<span class="track-date">relevance</span>' : `<select id="track-sort" class="pill-select" aria-label="Sort tracks"><option value="newest" ${filters.sort !== "oldest" ? "selected" : ""}>newest</option><option value="oldest" ${filters.sort === "oldest" ? "selected" : ""}>oldest</option></select>`}</div>`;
}

function render() {
  const discover = currentKind === "discover" && !currentQuery;
  const first = posts[0] && tracksForPost(posts[0])[0];
  const total = summary ? `${summary.total} releases · ${clockTime(summary.knownDurationSec)} ${summary.unknownDurationCount ? "known duration" : "total"}` : loading ? "loading collection…" : "collection totals unavailable";
  root().innerHTML = `${discover ? `<section class="music-hero"><div class="hero-copy"><div><p class="eyebrow">${first ? `latest · ${releaseDate(posts[0].createdAt)}` : "original music · notes from here"}</p><h1>find your next<br />favorite<span>_</span></h1><p class="hero-lede">made here. heard everywhere. new sketches, finished songs, and the notes behind them.</p></div><div class="hero-actions">${first ? `<button class="orange-button" data-play-label="play latest" data-track="${escAttr(first.key)}">▶ play latest</button>` : getToken() ? '<a class="orange-button" href="#/admin/upload">↑ upload your first track</a>' : ""}<a href="#/tracks" class="hero-secondary">browse tracks →</a></div></div><div class="hero-art"><a class="hero-cover" href="${first ? `#/post/${escAttr(first.postId)}` : "#/tracks"}" aria-label="${first ? escAttr(first.title) : "Browse tracks"}">${artworkHtml(first)}</a><div class="hero-track"><span>${first ? escHtml(first.title) : "a space for the next sound"}</span><span>${first ? clockTime(first.duration) : "—"}</span></div></div></section>` : ""}
    <section class="collection-section" aria-label="${discover ? "Recent uploads" : "Tracks"}"><div class="collection-heading ${discover ? "" : "tracks-heading"}">${discover ? `<h2>recent — ${String(posts.length).padStart(2,"0")}</h2><a href="#/tracks">all tracks →</a>` : `<div><h1>${currentQuery ? "search results" : "tracks"}</h1><p>${currentQuery ? `“${escHtml(currentQuery)}” · ` : ""}${total}</p></div>${controls()}`}</div>
    ${!discover && posts.length ? '<div class="track-columns" aria-hidden="true"><span>#</span><span>title</span><span class="track-date">released</span><span class="track-views">views</span><span>length</span><span></span></div>' : ""}
    <div class="track-grid ${discover ? "recent-list" : ""}">${posts.map((p,i) => row(p,i,discover)).join("")}</div>
    ${!posts.length ? `<div class="music-empty" role="status"><h2>${loading ? "loading tracks…" : failed ? "tracks unavailable" : currentQuery || filters.category ? "no tracks found" : "the first sound is still to come."}</h2><p>${failed ? "try loading this collection again below." : currentQuery || filters.category ? "try another search or category." : "new recordings will appear here."}</p></div>` : ""}
    ${more ? `<button class="pill-btn music-more" id="music-more" ${loading ? "disabled" : ""}>${loading ? "loading…" : "load more tracks"}</button>` : ""}<p id="music-error" class="error-msg ${failed ? "" : "hidden"}" role="alert">${failed ? '<span>could not load tracks.</span> <button class="ghost-btn" id="music-retry">try again</button>' : ""}</p></section>
    <footer class="music-footer"><a href="#/">▥ sanctum</a><a href="#/archive">archive →</a><a href="#/admin">admin</a></footer>`;
  bindTrackControls(root(), posts.flatMap(tracksForPost));
  document.getElementById("music-more")?.addEventListener("click", () => fetchTracks(true));
  document.getElementById("music-retry")?.addEventListener("click", () => fetchTracks(false));
  document.getElementById("track-sort")?.addEventListener("change", (e) => { location.hash = collectionHash({ sort: e.target.value }); });
}

async function fetchTracks(append, navigation) {
  if (append && loading) return;
  const ticket = ++version;
  loading = true; failed = false; render(); root().setAttribute("aria-busy", "true");
  try {
    const params = new URLSearchParams({ hasAudio: "true" });
    if (currentQuery) params.set("q", currentQuery);
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    const summaryParams = params.toString();
    params.set("limit", currentKind === "discover" && !currentQuery ? "6" : "20");
    if (append && cursor) params.set("before", cursor);
    if (append && offset) params.set("offset", String(offset));
    const [data, totals] = await Promise.all([api("GET", `/posts?${params}`), append ? summary : api("GET", `/posts/summary?${summaryParams}`).catch(() => null)]);
    if (!Array.isArray(data.posts)) throw new Error("invalid track collection");
    if (ticket !== version || (navigation && !isCurrentNavigation(navigation))) return;
    posts = append ? posts.concat(data.posts) : data.posts;
    summary = totals; cursor = data.nextCursor; offset = data.nextOffset;
    more = currentKind !== "discover" && data.hasMore;
    loading = false; render();
    if (navigation) trackPageview(navigation, "board");
  } catch {
    if (ticket !== version || (navigation && !isCurrentNavigation(navigation))) return;
    loading = false; failed = true; render();
    document.getElementById("music-retry").onclick = () => fetchTracks(append, navigation);
  } finally { if (ticket === version) root().removeAttribute("aria-busy"); }
}

export function loadMusic(kind, query, navigation, restore = false, selections = {}) {
  if (restore && currentKind === kind && currentQuery === query && JSON.stringify(filters) === JSON.stringify(selections) && posts.length) {
    render(); trackPageview(navigation, "board"); return;
  }
  currentKind = kind; currentQuery = query; filters = selections; summary = null;
  posts = []; cursor = offset = null; more = false;
  return fetchTracks(false, navigation);
}
