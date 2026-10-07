import { isCurrentNavigation, trackPageview } from "./analytics.js";
import { state } from "./state.js";
import { api } from "./api.js";
import { CATEGORIES } from "./config.js";
import { boardHash } from "./board-params.js";
import {
  escHtml,
  escAttr,
  excerpt,
  groupByMonth,
  mediaTypeHtml,
  readingTime,
} from "./utils.js";
import { stripMarkdown } from "./markdown.js";

// === Board ===
let requestVersion = 0;
let loadingFirstPage = false;

// Tabs row: "all" plus one per category, each followed by its post count from
// GET /api/counts. When counts haven't loaded (or the endpoint failed) the tabs
// still render, just without numbers.
function renderCategoryNav() {
  const nav = document.getElementById("cat-nav");
  const tab = (cat, label) => {
    const n = state.counts ? state.counts[cat || "all"] : null;
    return `<button type="button" class="cat-tab${state.category === cat ? " active" : ""}" data-cat="${escAttr(cat || "")}" aria-pressed="${state.category === cat}">
      <span>${escHtml(label)}</span>${n != null ? `<span class="cat-count">${n}</span>` : ""}
    </button>`;
  };
  nav.innerHTML = tab(null, "all") + CATEGORIES.map((c) => tab(c, c)).join("");
}

async function fetchCounts() {
  try {
    const data = await api("GET", "/counts");
    state.counts = data.counts || null;
  } catch (err) {
    console.error("loadCounts:", err);
    state.counts = null;
  }
}

// "#tag ✕" pill at the right end of the search row. It sits there — not above
// the list — so the active filter stays visible while scrolling.
function renderTagFilter() {
  const el = document.getElementById("tag-filter");
  el.innerHTML = state.tag
    ? `<a class="tag-pill" href="${escAttr(boardHash(state.q, state.category, null))}" aria-label="Clear tag filter">#${escHtml(state.tag)} <span aria-hidden="true">✕</span></a>`
    : "";
}

function filterCat(cat) {
  location.hash = boardHash(state.q, cat, state.tag);
}

// Reset to the first page (category/search change, initial load).
export async function loadBoard(navigation) {
  return fetchPosts(false, navigation);
}

// Returning from a post to the same filters: re-show the pages already loaded
// (including any "load more" pages) so the saved scroll offset still exists.
// False when there is nothing usable cached; the caller then loads fresh.
export function showCachedBoard(navigation) {
  if (loadingFirstPage || state.loadingMore || !state.posts.length) return false;
  renderCategoryNav();
  renderTagFilter();
  renderPostList();
  trackPageview(navigation, "board");
  return true;
}

// append=false replaces the list; append=true pulls the next page via the cursor.
async function fetchPosts(append, navigation) {
  let loaded = false;
  let focusAfter = null;
  if (append && (state.loadingMore || !state.hasMore)) return;
  const version = append ? requestVersion : ++requestVersion;
  const errEl = document.getElementById("board-error");
  const list = document.getElementById("post-list");
  errEl.classList.add("hidden");
  state.loadingMore = true;
  if (!append) {
    loadingFirstPage = true;
    list.setAttribute("aria-busy", "true");
    renderPostList();
  }
  try {
    const params = new URLSearchParams();
    if (state.category) params.set("category", state.category);
    if (state.tag) params.set("tag", state.tag);
    if (state.q) params.set("q", state.q);
    if (append && state.nextCursor)
      params.set("before", state.nextCursor);
    if (append && state.nextOffset)
      params.set("offset", String(state.nextOffset));
    const qs = params.toString() ? `?${params}` : "";
    // Tab counts refresh with each fresh list (in parallel); on "load more" they stay as-is.
    const [data] = await Promise.all([
      api("GET", `/posts${qs}`),
      append ? null : fetchCounts(),
    ]);
    if (version !== requestVersion || (navigation && !isCurrentNavigation(navigation))) return;
    loaded = true;
    const fresh = data.posts || [];
    focusAfter = append && fresh.length ? fresh[0].postId : null;
    state.posts = append ? state.posts.concat(fresh) : fresh;
    state.hasMore = !!data.hasMore;
    state.nextCursor = data.nextCursor || null;
    state.nextOffset = data.nextOffset || null;
  } catch (err) {
    if (version !== requestVersion) return;
    console.error("loadBoard:", err);
    if (!append) {
      // Keep the last successful list visible while the request can be retried.
      if (!state.posts.length) state.hasMore = false;
    }
    errEl.textContent = "could not load posts";
    errEl.classList.remove("hidden");
  } finally {
    if (version === requestVersion) {
      state.loadingMore = false;
      loadingFirstPage = false;
      list.removeAttribute("aria-busy");
      renderCategoryNav();
      renderTagFilter();
      renderPostList();
      // The "load more" button was just replaced; move focus to the first new post.
      if (focusAfter) list.querySelector(`[href="#/post/${CSS.escape(focusAfter)}"]`)?.focus();
      if (loaded && navigation) trackPageview(navigation, "board");
    }
  }
}

const monthDay = (ts) =>
  new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function postRow(p) {
  const text = excerpt(stripMarkdown(p.content || ""), 180);
  const thumb = p.mediaThumbnail
    ? mediaTypeHtml(p.mediaThumbnail.type, p.mediaThumbnail.url, "thumb")
    : "";
  const tagsHtml =
    p.tags && p.tags.length
      ? `<div class="card-tags">${p.tags
          .slice(0, 4)
          .map((t) => `<span class="card-tag">#${escHtml(t)}</span>`)
          .join("")}</div>`
      : "";
  return `<a class="post-card" href="#/post/${escAttr(p.postId)}">
    <div class="post-card-main">
      <div class="post-meta">
        <span class="cat-badge">${escHtml(p.category)}</span>
        <span aria-hidden="true">·</span>
        <span>${escHtml(monthDay(p.createdAt))}</span>
        <span aria-hidden="true">·</span>
        <span>${escHtml(readingTime(p.content || ""))}</span>
      </div>
      <div class="post-title">${escHtml(p.title)}</div>
      <div class="post-excerpt">${escHtml(text)}</div>
      ${tagsHtml}
    </div>
    ${thumb}
  </a>`;
}

function renderPostList() {
  const el = document.getElementById("post-list");
  // Grouping is recomputed from the full list on every render — including after
  // "load more" — so a new page's posts join the last month heading when they're
  // from the same month.
  const groups = groupByMonth(state.posts);
  if (!groups.length) {
    el.innerHTML = `<div class="empty-msg" role="status">${loadingFirstPage ? "loading posts…" : state.q || state.tag ? "no matches" : "nothing here yet"}</div>`;
    return;
  }
  const body = groups
    .map(
      (g) =>
        `<div class="month-heading">${escHtml(g.month)}</div>${g.posts
          .map(postRow)
          .join("")}`,
    )
    .join("");
  const more = state.hasMore
    ? `<button id="load-more" class="btn load-more-btn" type="button">${state.loadingMore ? "loading…" : "load more"}</button>`
    : "";
  el.innerHTML = body + more;
  const lm = document.getElementById("load-more");
  if (lm) lm.addEventListener("click", () => fetchPosts(true));
}

// A search owns one history entry: the first update pushes it, and later updates
// replace it (re-routing by hand, since replaceState fires no hashchange) for as
// long as the URL is still that entry. Back, a tab click or any other navigation
// moves the URL off it, so the next search pushes a fresh entry.
export function initBoard(reroute) {
  let searchTimer = null;
  let searchEntry = null;
  const input = document.getElementById("search-input");
  input.addEventListener("input", () => {
    // Capture now: a route() that lands during the debounce (e.g. a tab click)
    // rewrites the input from the hash, and the typed query must survive it.
    const val = input.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const next = boardHash(val, state.category, state.tag);
      const current = location.hash || "#/";
      if (next === current) return;
      const replace = current === searchEntry;
      searchEntry = next;
      if (replace) {
        history.replaceState(history.state, "", next);
        reroute();
      } else {
        location.hash = next;
      }
    }, 250);
  });
  document.getElementById("cat-nav").addEventListener("click", (e) => {
    const tab = e.target.closest(".cat-tab");
    if (!tab) return;
    filterCat(tab.dataset.cat || null);
  });
}
