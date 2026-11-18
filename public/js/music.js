import { api } from "./api.js";
import { escHtml, escAttr, clockTime } from "./utils.js";
import { tracksForPost } from "./music-data.js";
import { bindTrackControls } from "./player.js";
import { isCurrentNavigation, trackPageview } from "./analytics.js";

let posts = [], cursor = null, offset = null, more = false, loading = false, failed = false;
let version = 0, currentQuery = "", currentKind = "discover";
const root = () => document.getElementById("music-content");

export function artworkHtml(track, cls = "") {
  return track.artwork
    ? `<img class="${cls}" src="${escAttr(track.artwork)}" alt="" loading="lazy" />`
    : `<span class="art-placeholder ${cls}" aria-hidden="true">s<span>♪</span></span>`;
}

function card(post) {
  const track = tracksForPost(post)[0];
  if (!track) return "";
  return `<article class="track-card">
    <div class="track-cover"><a href="#/post/${escAttr(post.postId)}" tabindex="-1" aria-hidden="true">${artworkHtml(track)}</a>
      <button class="track-play" data-track="${escAttr(track.key)}" aria-label="Play ${escAttr(track.title)}">▶</button></div>
    <a class="track-title" href="#/post/${escAttr(post.postId)}">${escHtml(post.title)}</a>
    <span class="track-artist">${escHtml(track.artist)}</span>
    <div class="track-card-meta"><span>${escHtml(post.tags?.[0] || "Independent sounds")}</span><span>${clockTime(track.duration)}</span></div>
  </article>`;
}

function render() {
  const discover = currentKind === "discover" && !currentQuery;
  const first = posts[0] && tracksForPost(posts[0])[0];
  root().innerHTML = `${discover ? `<section class="music-hero">
    <div class="hero-copy"><p class="eyebrow">INDEPENDENT SOUNDS. NO LIMITS.</p><h1>Find your<br />next <em>obsession.</em></h1>
      <p>A place for the sounds that stay with you.<br />Discover something made from the heart.</p>
      <div class="hero-actions">${first ? `<button class="orange-button" data-play-label="Start listening" data-track="${escAttr(first.key)}">▶ Start listening</button>` : `<a class="orange-button" href="#/admin/upload">↑ Upload your first track</a>`}<a href="#/tracks" class="hero-secondary">Explore tracks ↗</a></div>
      <div class="hero-caption"><span class="live-dot"></span> Your corner of the sound.</div></div>
    <div class="hero-art">${first?.artwork ? artworkHtml(first) : `<div class="record-art" aria-hidden="true"><div class="record"><span>s.</span></div><span class="record-sticker">SOUND<br />STARTS<br />HERE.</span></div>`}
      ${first ? `<a class="hero-track" href="#/post/${escAttr(first.postId)}"><small>LATEST RELEASE</small><strong>${escHtml(first.title)}</strong><span>${escHtml(first.artist)} ↗</span></a>` : ""}</div>
    </section>` : ""}
    <section class="collection-section" aria-label="${discover ? "Recent uploads" : "Tracks"}">
    <div class="collection-heading"><div><p class="eyebrow">${discover ? "FRESH FROM THE SOURCE" : "THE COLLECTION"}</p><h${discover ? "2" : "1"}>${currentQuery ? `Results for “${escHtml(currentQuery)}”` : discover ? "Fresh sounds. New favorites." : "All tracks"}</h${discover ? "2" : "1"}><p>${discover ? "The latest releases, ready for your rotation." : "Press play. See where it takes you."}</p></div>${discover ? `<a class="text-link" href="#/tracks">View all tracks →</a>` : ""}</div>
    <div class="track-grid">${posts.map(card).join("")}</div>
    ${!posts.length ? `<div class="music-empty" role="status"><span>♫</span><h2>${loading ? "Finding your sound…" : failed ? "Tracks unavailable" : currentQuery ? "No tracks found" : "The first sound starts with you."}</h2><p>${failed ? "Try loading this collection again below." : currentQuery ? "Try a different title or description." : "Upload a track and make this space your own."}</p>${!loading && !failed && !currentQuery ? `<a class="orange-button" href="#/admin/upload">Upload a track</a>` : ""}</div>` : ""}
    ${more ? `<button class="pill-btn music-more" id="music-more" ${loading ? "disabled" : ""}>${loading ? "Loading…" : "Load more tracks"}</button>` : ""}
    <p id="music-error" class="error-msg hidden" role="alert"></p></section>
    <aside class="creator-banner"><div><p class="eyebrow">SOMETHING TO SHARE?</p><h2>Let your sound find its people.</h2><p>Demos, deep cuts, midnight ideas. They belong here.</p></div><a class="orange-button" href="#/admin/upload">↑ Upload a track</a></aside>
    <footer class="music-footer"><a class="footer-wordmark" href="#/">sanctum<span>®</span></a><span>A little more human. A little more sound.</span><a href="#/archive">Explore the archive ↗</a></footer>`;
  bindTrackControls(root(), posts.flatMap(tracksForPost));
  document.getElementById("music-more")?.addEventListener("click", () => fetchTracks(true));
}

async function fetchTracks(append, navigation) {
  if (append && loading) return;
  const ticket = ++version;
  loading = true; failed = false;
  render();
  root().setAttribute("aria-busy", "true");
  try {
    const params = new URLSearchParams({ hasAudio: "true", limit: currentKind === "discover" && !currentQuery ? "6" : "20" });
    if (currentQuery) params.set("q", currentQuery);
    if (append && cursor) params.set("before", cursor);
    if (append && offset) params.set("offset", String(offset));
    const data = await api("GET", `/posts?${params}`);
    if (!Array.isArray(data.posts)) throw new Error("invalid track collection");
    if (ticket !== version || (navigation && !isCurrentNavigation(navigation))) return;
    posts = append ? posts.concat(data.posts || []) : data.posts || [];
    cursor = data.nextCursor; offset = data.nextOffset;
    more = currentKind !== "discover" && data.hasMore;
    loading = false;
    render();
    if (navigation) trackPageview(navigation, "board");
  } catch {
    if (ticket !== version || (navigation && !isCurrentNavigation(navigation))) return;
    loading = false; failed = true; render();
    const error = document.getElementById("music-error");
    error.classList.remove("hidden");
    error.innerHTML = `Could not load tracks. <button class="ghost-btn" id="music-retry">Try again</button>`;
    document.getElementById("music-retry").onclick = () => fetchTracks(append, navigation);
  } finally {
    if (ticket === version) root().removeAttribute("aria-busy");
  }
}

export function loadMusic(kind, query, navigation, restore = false) {
  if (restore && currentKind === kind && currentQuery === query && posts.length) {
    render(); trackPageview(navigation, "board"); return;
  }
  currentKind = kind; currentQuery = query; posts = []; cursor = offset = null; more = false;
  return fetchTracks(false, navigation);
}
