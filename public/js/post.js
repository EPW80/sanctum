import { isCurrentNavigation, trackPageview } from "./analytics.js";
import { api } from "./api.js";
import { REACTIONS, TIPS_ENABLED } from "./config.js";
import { boardHash } from "./board-params.js";
import {
  escHtml,
  escAttr,
  formatDate,
  formatDateTime,
  postPublishState,
  readingTime,
} from "./utils.js";
import { tracksForPost } from "./music-data.js";
import { bindTrackControls, audioCard } from "./player.js";
import { artworkHtml } from "./music.js";
import { tip } from "./tip.js";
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

function mediaBlock(m) {
  const src = escAttr(m.url || "");
  if (m.type?.startsWith("image/")) return `<figure class="post-figure"><img src="${src}" alt="" loading="lazy" /></figure>`;
  if (m.type?.startsWith("video/")) return `<figure class="post-figure"><video controls preload="metadata" src="${src}"></video></figure>`;
  return "";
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
    const tracks = tracksForPost(p);
    document.querySelectorAll("[data-nav]").forEach((link) => {
      if (link.dataset.nav === (tracks.length ? "tracks" : "archive")) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const coverId = p.media?.find((m) => m.type?.startsWith("image/"))?.id;
    const mediaHtml =
      p.media && p.media.length
        ? `<div class="post-media">${p.media
            .filter((m) => !tracks.length || m.id !== coverId)
            .map((m) => mediaBlock(m))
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
      <span class="react-icon" aria-hidden="true">${escHtml(r.key === "skull" ? "♥" : r.glyph)}</span>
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
    const meta = `<div class="post-full-meta">${escHtml(p.category)} · ${escHtml(formatDate(p.createdAt).toLowerCase())} · ${!tracks.length ? escHtml(readingTime(p.content)) + " · " : ""}${escHtml(String(p.viewCount || 0))} ${p.viewCount === 1 ? "view" : "views"}${edited}</div>`;
    el.innerHTML = `
    ${banner}
    ${tracks.length ? `<div class="track-detail-header"><div class="track-detail-art">${artworkHtml(tracks[0])}</div><div class="track-detail-info">${meta}<h1 class="post-full-title">${escHtml(p.title)}</h1><p>${escHtml(p.artist || "sanctum")}</p><div class="track-audio-list">${tracks.map(audioCard).join("")}</div><button id="share-track" class="pill-btn share-track">copy link ↗</button><span id="share-status" role="status"></span></div></div>` : `${meta}<h1 class="post-full-title">${escHtml(p.title)}</h1>`}
    <div class="post-full-content">${renderMarkdown(p.content)}</div>
    ${mediaHtml}
    <div class="post-footer-row">
      <div class="react-row">${reactionsHtml}</div>
      ${TIPS_ENABLED ? '<button class="ghost-btn post-tip" id="post-tip">put a coin in the jar →</button>' : ""}
    </div>
    ${tagsHtml}
    ${navHtml}
  `;
    el.querySelector(".react-row").addEventListener("click", (ev) => {
      const btn = ev.target.closest(".react-btn");
      if (btn && !btn.classList.contains("reacted"))
        reactPost(p.postId, btn.dataset.type, btn);
    });
    bindTrackControls(el, tracks);
    el.querySelector("#post-tip")?.addEventListener("click", () => tip.open());
    el.querySelector("#share-track")?.addEventListener("click", async () => {
      const status = el.querySelector("#share-status");
      try { await navigator.clipboard.writeText(location.href); status.textContent = " link copied"; }
      catch { status.textContent = " copy this page’s address to share it."; }
    });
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
