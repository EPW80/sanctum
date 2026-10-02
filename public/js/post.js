import { api } from "./api.js";
import { REACTIONS } from "./config.js";
import { escHtml, escAttr, formatDate, formatDateTime, postPublishState, readingTime, mediaTypeHtml } from "./utils.js";
import { renderMarkdown } from "./markdown.js";

// === Single Post ===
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

export async function loadPost(id) {
  const el = document.getElementById("post-content");
  try {
    const data = await api("GET", `/posts/${id}`);
    const p = data.post;
    let mediaHtml = "";
    if (p.media && p.media.length) {
      mediaHtml = `<div class="post-media">${p.media.map((m) => mediaTypeHtml(m.type, m.url, "full")).join("")}</div>`;
    }
    const reactionsHtml = REACTIONS.map((r) => {
      const reacted =
        localStorage.getItem(`sanctum_react_${p.postId}_${r.key}`) ===
        "1";
      const count = (p.reactions && p.reactions[r.key]) || 0;
      return `<button type="button" class="react-btn${reacted ? " reacted" : ""}"
      data-type="${escAttr(r.key)}"${reacted ? " disabled" : ""}
      aria-label="${escAttr(r.label)}" title="${escAttr(r.label)}">
      <span class="react-icon">${escHtml(r.glyph)}</span>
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
    const tagsHtml =
      p.tags && p.tags.length
        ? `<div class="post-tags">${p.tags.map((t) => `<a class="tag-chip" href="#/?tag=${encodeURIComponent(t)}">#${escHtml(t)}</a>`).join("")}</div>`
        : "";
    el.innerHTML = `
    ${banner}
    <div class="post-full-meta">
      <span>${escHtml(p.category)}</span>
      <span>${formatDate(p.createdAt)}</span>
      <span>${escHtml(readingTime(p.content))}</span>
      <span>${escHtml(String(p.viewCount || 0))} ${p.viewCount === 1 ? "view" : "views"}</span>
      ${p.updatedAt && p.updatedAt !== p.createdAt ? `<span>(edited)</span>` : ""}
    </div>
    <h1 class="post-full-title">${escHtml(p.title)}</h1>
    <div class="post-full-content">${renderMarkdown(p.content)}</div>
    ${mediaHtml}
    ${tagsHtml}
    <div class="react-row">${reactionsHtml}</div>
  `;
    el.querySelector(".react-row").addEventListener("click", (ev) => {
      const btn = ev.target.closest(".react-btn");
      if (btn && !btn.classList.contains("reacted"))
        reactPost(p.postId, btn.dataset.type, btn);
    });
  } catch {
    el.innerHTML = `<div class="empty-msg">post not found</div>`;
  }
}

export function initPost() {
  document.getElementById("btn-post-back").addEventListener("click", () => {
    location.hash = "#/";
  });
}
