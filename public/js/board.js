import { isCurrentNavigation, trackPageview } from "./analytics.js";
import { state } from "./state.js";
import { api } from "./api.js";
import { CATEGORIES } from "./config.js";
import { boardHash } from "./board-params.js";
import {
  escHtml,
  escAttr,
  clockTime,
  groupByMonth,
} from "./utils.js";
import { tracksForPost } from "./music-data.js";

// === Board ===
let requestVersion = 0;
let loadingFirstPage = false;

// Tabs row: "all" plus one per category, each followed by its post count from
// public catalog facets, with /api/counts as a fallback. When totals are
// unavailable the tabs still render, just without numbers.
function renderCategoryNav() {
  const nav = document.getElementById("cat-nav");
  const tab = (cat, label) => {
    const n = state.counts ? state.counts[cat || "all"] : null;
    return `<button type="button" class="cat-tab${state.category === cat ? " active" : ""}" data-cat="${escAttr(cat || "")}" aria-pressed="${state.category === cat}">
      <span>${escHtml(label)}</span>${n != null ? `<span class="cat-count">${n}</span>` : ""}
    </button>`;
  };
  nav.innerHTML = tab(null, "all") + CATEGORIES.map((c) => tab(c, c)).join("");
  const years = state.summary?.years || [];
  document.getElementById("archive-years").innerHTML = `<a class="${!state.year ? "active" : ""}" href="${escAttr(boardHash(state.q, state.category, state.tag))}" ${!state.year ? 'aria-current="true"' : ""}>${!state.year ? "●" : "○"} all years</a>` + years.map((r) => `<a class="${state.year === String(r.year) ? "active" : ""}" href="${escAttr(boardHash(state.q, state.category, state.tag, r.year))}" ${state.year === String(r.year) ? 'aria-current="true"' : ""}>${state.year === String(r.year) ? "●" : "○"} ${r.year} · ${r.count}</a>`).join("");
}

// "#tag ✕" pill at the right end of the search row. It sits there — not above
// the list — so the active filter stays visible while scrolling.
function renderTagFilter() {
  const el = document.getElementById("tag-filter");
  el.innerHTML = state.tag
    ? `<a class="tag-pill" href="${escAttr(boardHash(state.q, state.category, null, state.year))}" aria-label="Clear tag filter">#${escHtml(state.tag)} <span aria-hidden="true">✕</span></a>`
    : "";
}

function filterCat(cat) {
  location.hash = boardHash(state.q, cat, state.tag, state.year);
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
    if (state.year) params.set("year", state.year);
    const summaryParams = params.toString();
    if (append && state.nextCursor)
      params.set("before", state.nextCursor);
    if (append && state.nextOffset)
      params.set("offset", String(state.nextOffset));
    const qs = params.toString() ? `?${params}` : "";
    // Tab counts refresh with each fresh list (in parallel); on "load more" they stay as-is.
    const [data, counts, summary] = await Promise.all([
      api("GET", `/posts${qs}`),
      append ? null : api("GET", "/counts").catch(() => null),
      append ? state.summary : api("GET", `/posts/summary?${summaryParams}`).catch(() => null),
    ]);
    if (version !== requestVersion || (navigation && !isCurrentNavigation(navigation))) return;
    if (!Array.isArray(data.posts)) throw new Error("invalid post collection");
    if (!append) {
      state.counts = summary ? { ...summary.categories, all: Object.values(summary.categories).reduce((n,v) => n+v,0) } : counts?.counts || null;
      state.summary = summary;
    }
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
    errEl.innerHTML = 'could not load posts. <button type="button" class="ghost-btn" id="board-retry">retry</button>';
    document.getElementById("board-retry").onclick = () => fetchPosts(append, navigation);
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

function postRow(p) {
  const audio = tracksForPost(p);
  const day = String(new Date(p.createdAt).getUTCDate()).padStart(2,"0");
  return `<a class="post-card" href="#/post/${escAttr(p.postId)}"><span class="archive-day">${day}</span><span class="post-title">${escHtml(p.title)}</span><span class="archive-kind">${audio.length ? "track" : "post"}</span><span class="archive-duration">${audio.length ? clockTime(audio[0].duration) : "—"}</span></a>`;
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
        `<section class="archive-month"><h2 class="month-heading">${escHtml(g.month)}</h2><div>${g.posts
          .map(postRow)
          .join("")}</div></section>`,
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
      const next = boardHash(val, state.category, state.tag, state.year);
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
