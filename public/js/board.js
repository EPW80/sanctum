import { state } from "./state.js";
import { api } from "./api.js";
import { CATEGORIES } from "./config.js";
import { boardHash } from "./board-params.js";
import { escHtml, escAttr, formatDate, mediaTypeHtml } from "./utils.js";
import { stripMarkdown } from "./markdown.js";

// === Board ===
function renderCategoryNav() {
  const nav = document.getElementById("cat-nav");
  const pills = [
    `<button class="cat-pill${!state.category ? " active" : ""}" data-cat="">all</button>`,
  ];
  CATEGORIES.forEach((c) => {
    pills.push(
      `<button class="cat-pill${state.category === c ? " active" : ""}" data-cat="${escAttr(c)}">${escHtml(c)}</button>`,
    );
  });
  nav.innerHTML = pills.join("");
}

function filterCat(cat) {
  location.hash = boardHash(state.q, cat, state.tag);
}

// Reset to the first page (category/search change, initial load).
export async function loadBoard() {
  return fetchPosts(false);
}

// append=false replaces the list; append=true pulls the next page via the cursor.
async function fetchPosts(append) {
  if (append && (state.loadingMore || !state.hasMore)) return;
  const errEl = document.getElementById("board-error");
  errEl.classList.add("hidden");
  state.loadingMore = true;
  try {
    const params = new URLSearchParams();
    if (state.category) params.set("category", state.category);
    if (state.tag) params.set("tag", state.tag);
    if (state.q) params.set("q", state.q);
    if (append && state.nextCursor)
      params.set("before", state.nextCursor);
    const qs = params.toString() ? `?${params}` : "";
    const data = await api("GET", `/posts${qs}`);
    const fresh = data.posts || [];
    state.posts = append ? state.posts.concat(fresh) : fresh;
    state.hasMore = !!data.hasMore;
    state.nextCursor = data.nextCursor || null;
  } catch (err) {
    console.error("loadBoard:", err);
    if (!append) {
      state.posts = [];
      state.hasMore = false;
      state.nextCursor = null;
    }
    errEl.textContent = "could not load posts";
    errEl.classList.remove("hidden");
  } finally {
    state.loadingMore = false;
  }
  renderCategoryNav();
  renderPostList();
}

function renderPostList() {
  const el = document.getElementById("post-list");
  const posts = state.posts;
  const filterBar = state.tag
    ? `<div class="filter-bar">tagged <strong>#${escHtml(state.tag)}</strong> <a class="filter-clear" href="${boardHash(state.q, state.category, null)}">✕ clear</a></div>`
    : "";
  if (!posts.length) {
    el.innerHTML =
      filterBar +
      `<div class="empty-msg">${state.q || state.tag ? "no matches" : "nothing here yet"}</div>`;
    return;
  }
  const cards = posts
    .map((p) => {
      const excerpt = stripMarkdown(p.content || "")
        .slice(0, 180)
        .replace(/\n/g, " ");
      const thumb = p.mediaThumbnail
        ? mediaTypeHtml(
            p.mediaThumbnail.type,
            p.mediaThumbnail.url,
            "thumb",
          )
        : "";
      const tagsHtml =
        p.tags && p.tags.length
          ? `<div class="card-tags">${p.tags
              .slice(0, 4)
              .map((t) => `<span class="tag-chip">#${escHtml(t)}</span>`)
              .join("")}</div>`
          : "";
      return `<a class="post-card" href="#/post/${escAttr(p.postId)}">
    <div class="post-meta">
      <span class="cat-badge">${escHtml(p.category)}</span>
      <span>${formatDate(p.createdAt)}</span>
    </div>
    <div class="post-title">${escHtml(p.title)}</div>
    <div class="post-excerpt">${escHtml(excerpt)}</div>
    ${tagsHtml}
    ${thumb}
  </a>`;
    })
    .join("");
  const more = state.hasMore
    ? `<button id="load-more" class="btn load-more-btn" type="button">${state.loadingMore ? "loading…" : "load more"}</button>`
    : "";
  el.innerHTML = filterBar + cards + more;
  const lm = document.getElementById("load-more");
  if (lm) lm.addEventListener("click", () => fetchPosts(true));
}

export function initBoard() {
  let searchTimer = null;
  document.getElementById("search-input").addEventListener("input", (e) => {
    const val = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      location.hash = boardHash(val.trim(), state.category, state.tag);
    }, 250);
  });
  document.getElementById("cat-nav").addEventListener("click", (e) => {
    const pill = e.target.closest(".cat-pill");
    if (!pill) return;
    filterCat(pill.dataset.cat || null);
  });
}
