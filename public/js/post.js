import { isCurrentNavigation, trackPageview } from "./analytics.js";
import { api } from "./api.js";
import { REACTIONS } from "./config.js";
import { boardHash } from "./board-params.js";
import {
  escHtml,
  escAttr,
  formatDate,
  formatDateTime,
  postPublishState,
  readingTime,
  clockTime,
} from "./utils.js";
import { renderMarkdown } from "./markdown.js";

// === Single Post ===

// One-shot reaction: the pill fills straight away and the count is corrected once
// the server answers. A failure rolls both back and re-arms the pill.
async function reactPost(postId, type, btn) {
  if (btn.classList.contains("reacted") || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add("reacted");
  const countEl = btn.querySelector(".react-count");
  const prev = parseInt(countEl.textContent, 10) || 0;
  countEl.textContent = String(prev + 1);
  try {
    const data = await api("POST", `/posts/${postId}/react`, { type });
    countEl.textContent = String(
      (data.reactions && data.reactions[type]) || prev + 1,
    );
    localStorage.setItem(`sanctum_react_${postId}_${type}`, "1");
  } catch (err) {
    console.error("react:", err);
    countEl.textContent = String(prev);
    btn.disabled = false;
    btn.classList.remove("reacted");
  }
}

// Media in the reading view. Images sit in a bare figure; audio becomes the card
// from the spec — round play button, title, 3px progress bar, mono duration — with
// a hidden <audio> doing the actual playback; video keeps its native controls.
function mediaBlock(m, title) {
  if (!m || !m.type) return "";
  const src = escAttr(m.url || "");
  if (m.type.startsWith("image/"))
    return `<figure class="post-figure"><img src="${src}" alt="" loading="lazy" /></figure>`;
  if (m.type.startsWith("audio/"))
    return `<div class="audio-card">
      <audio class="audio-el" preload="metadata" src="${src}"></audio>
      <button type="button" class="audio-play" data-title="${escAttr(title)}"
        aria-label="Play ${escAttr(title)}">
        <span class="audio-glyph" aria-hidden="true">&#9654;</span>
      </button>
      <div class="audio-body">
        <span class="audio-title">${escHtml(title)}</span>
        <input type="range" class="audio-track" min="0" max="100" step="0.1"
          value="0" aria-label="Seek ${escAttr(title)}" />
      </div>
      <span class="audio-time">--:--</span>
    </div>`;
  if (m.type.startsWith("video/"))
    return `<figure class="post-figure"><video controls preload="metadata" src="${src}"></video></figure>`;
  return "";
}

// Playback wiring for one post's audio cards: play/pause, position, seek, duration.
// Only one track plays at a time; a track that fails to load disarms its controls.
function wireAudioCards(root) {
  const cards = Array.from(root.querySelectorAll(".audio-card"));
  const tracks = cards.map((c) => c.querySelector(".audio-el"));
  cards.forEach((card, i) => {
    const el = tracks[i];
    const btn = card.querySelector(".audio-play");
    const glyph = btn.querySelector(".audio-glyph");
    const seek = card.querySelector(".audio-track");
    const time = card.querySelector(".audio-time");
    const title = btn.dataset.title || "";
    const sync = () => {
      glyph.innerHTML = el.paused ? "&#9654;" : "&#10074;&#10074;";
      btn.setAttribute("aria-label", `${el.paused ? "Play" : "Pause"} ${title}`);
      btn.classList.toggle("is-playing", !el.paused);
    };
    const paint = () => {
      const pct = el.duration > 0 ? (el.currentTime / el.duration) * 100 : 0;
      seek.value = pct.toFixed(1);
      seek.style.setProperty("--pct", `${pct.toFixed(2)}%`);
    };
    const showDuration = () => {
      time.textContent = clockTime(el.duration);
    };
    el.addEventListener("loadedmetadata", () => {
      showDuration();
      paint();
    });
    el.addEventListener("durationchange", showDuration);
    el.addEventListener("timeupdate", paint);
    el.addEventListener("play", sync);
    el.addEventListener("pause", sync);
    el.addEventListener("ended", () => {
      el.currentTime = 0;
      paint();
      sync();
    });
    el.addEventListener("error", () => {
      btn.disabled = true;
      btn.title = "audio unavailable";
      btn.setAttribute("aria-label", `${title} — audio unavailable`);
      seek.disabled = true;
      time.textContent = "--:--";
    });
    btn.addEventListener("click", () => {
      if (!el.paused) {
        el.pause();
        return;
      }
      tracks.forEach((other) => {
        if (other !== el) other.pause();
      });
      el.play().catch((err) => console.error("audio play:", err));
    });
    seek.addEventListener("input", () => {
      if (!(el.duration > 0)) return;
      el.currentTime = (Number(seek.value) / 100) * el.duration;
      paint();
    });
    showDuration();
  });
}

// "← older" / "newer →" card. `target` is the { postId, title } the API sends as
// `prev` / `next`; a missing neighbour renders nothing.
function navCard(label, target, cls) {
  if (!target) return "";
  return `<a class="post-nav-card ${cls}" href="#/post/${escAttr(target.postId)}">
    <span class="post-nav-label">${escHtml(label)}</span>
    <span class="post-nav-title">${escHtml(target.title)}</span>
  </a>`;
}

export async function loadPost(id, navigation) {
  const el = document.getElementById("post-content");
  // Clear the previous post so an older/newer jump never shows stale content.
  el.innerHTML = `<div class="empty-msg" role="status">loading…</div>`;
  el.setAttribute("aria-busy", "true");
  try {
    const data = await api("GET", `/posts/${encodeURIComponent(id)}`);
    if (navigation && !isCurrentNavigation(navigation)) return;
    const p = data.post;
    document.title = `${p.title} · sanctum`;
    const mediaHtml =
      p.media && p.media.length
        ? `<div class="post-media">${p.media
            .map((m) => mediaBlock(m, p.title))
            .join("")}</div>`
        : "";
    const reactionsHtml = REACTIONS.map((r) => {
      const reacted =
        localStorage.getItem(`sanctum_react_${p.postId}_${r.key}`) ===
        "1";
      const count = (p.reactions && p.reactions[r.key]) || 0;
      return `<button type="button" class="react-btn${reacted ? " reacted" : ""}"
      data-type="${escAttr(r.key)}"${reacted ? " disabled" : ""}
      aria-label="${escAttr(r.label)}" title="${escAttr(r.label)}">
      <span class="react-icon" aria-hidden="true">${escHtml(r.glyph)}</span>
      <span class="react-count">${escHtml(String(count))}</span>
    </button>`;
    }).join("");
    const pubState = postPublishState(p);
    const banner =
      pubState === "draft"
        ? `<div class="preview-banner">draft — not publicly visible</div>`
        : pubState === "scheduled"
          ? `<div class="preview-banner">scheduled for ${escHtml(formatDateTime(p.publishAt))} — not yet public</div>`
          : "";
    // Tags filter the board and clear the category filter — the same hash the
    // board's own tag chips use.
    const tagsHtml =
      p.tags && p.tags.length
        ? `<div class="post-tags">${p.tags
            .map(
              (t) =>
                `<a class="post-tag" href="${escAttr(boardHash("", null, t))}">#${escHtml(t)}</a>`,
            )
            .join("")}</div>`
        : "";
    // Both neighbours → one card per column, the newer right-aligned in the last.
    // A lone card (the first or last post) takes the full width and reads normally.
    const navCards =
      navCard("← older", data.prev, "nav-older") +
      navCard("newer →", data.next, "nav-newer");
    const navHtml = navCards
      ? `<div class="post-nav${data.prev && data.next ? "" : " single"}">${navCards}</div>`
      : "";
    const edited =
      p.updatedAt && p.updatedAt !== p.createdAt
        ? `<span aria-hidden="true">·</span><span>edited</span>`
        : "";
    el.innerHTML = `
    ${banner}
    <div class="post-full-meta">
      <span class="post-meta-cat">${escHtml(p.category)}</span>
      <span aria-hidden="true">·</span>
      <span>${escHtml(formatDate(p.createdAt))}</span>
      <span aria-hidden="true">·</span>
      <span>${escHtml(readingTime(p.content))}</span>
      <span aria-hidden="true">·</span>
      <span>${escHtml(String(p.viewCount || 0))} ${p.viewCount === 1 ? "view" : "views"}</span>
      ${edited}
    </div>
    <h1 class="post-full-title">${escHtml(p.title)}</h1>
    <div class="post-full-content">${renderMarkdown(p.content)}</div>
    ${mediaHtml}
    <div class="post-footer-row">
      <div class="react-row">${reactionsHtml}</div>
      ${tagsHtml}
    </div>
    ${navHtml}
  `;
    el.querySelector(".react-row").addEventListener("click", (ev) => {
      const btn = ev.target.closest(".react-btn");
      if (btn && !btn.classList.contains("reacted"))
        reactPost(p.postId, btn.dataset.type, btn);
    });
    wireAudioCards(el);
    if (navigation && pubState === "published") trackPageview(navigation, "post", p.postId);
  } catch (err) {
    if (navigation && !isCurrentNavigation(navigation)) return;
    document.title = "sanctum";
    el.innerHTML =
      err.status === 404
        ? `<div class="empty-msg" role="status">post not found</div>`
        : `<div class="empty-msg" role="status">could not load post</div>
           <p class="post-retry"><button type="button" class="pill-btn" id="btn-post-retry">retry</button></p>`;
    const retry = el.querySelector("#btn-post-retry");
    if (retry) retry.addEventListener("click", () => loadPost(id, navigation));
  } finally {
    if (!navigation || isCurrentNavigation(navigation)) el.removeAttribute("aria-busy");
  }
}

// Back returns to the board as it was (filters, search, scroll). Straight from
// the board that is history.back(); after older/newer jumps it is the last
// board hash. The router supplies both, since views don't import it.
export function initPost({ cameFromBoard, lastBoardHash }) {
  document.getElementById("btn-post-back").addEventListener("click", () => {
    if (cameFromBoard()) history.back();
    else location.hash = lastBoardHash();
  });
}
