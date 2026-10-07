import { initStats, showStats, clearStats } from "./stats.js";
import { api } from "./api.js";
import { setToken, saveSession, clearSession } from "./auth.js";
import { escHtml, escAttr, formatDate, formatDateTime, postPublishState } from "./utils.js";
import { initCompose, hideCompose, leaveCompose, editPost, confirmDeletePost } from "./compose.js";

const $ = (id) => document.getElementById(id);

// Status filter tabs: [key, label]. Keys match postPublishState().
const FILTERS = [
  ["all", "all"],
  ["published", "published"],
  ["draft", "drafts"],
  ["scheduled", "scheduled"],
];
let adminFilter = "all";
let adminPosts = [];
let loadFailed = false;

// === Admin Auth ===
function showLoginError(show) {
  const errEl = $("admin-login-error");
  errEl.textContent = "invalid token";
  errEl.classList.toggle("hidden", !show);
}

async function adminAuth(e) {
  e.preventDefault();
  showLoginError(false);
  const token = $("admin-token-input").value.trim();
  if (!token) return showLoginError(true);
  setToken(token);
  try {
    await api("GET", "/auth/check");
    saveSession();
    $("admin-token-input").value = "";
    showAdminPanel();
  } catch {
    clearSession();
    showLoginError(true);
  }
}

function adminLogout() {
  leaveCompose(() => {
    hideCompose();
    clearStats();
    clearSession();
    location.hash = "#/";
  });
}

// Shown above the list for edit/delete failures; cleared on the next list load.
function showListError(msg) {
  const el = $("admin-list-error");
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
}

export function showAdminLogin() {
  clearStats();
  $("form-admin-login").classList.remove("hidden");
  $("admin-panel").classList.add("hidden");
  $("btn-admin-logout").classList.add("hidden");
}

export async function showAdminPanel() {
  $("form-admin-login").classList.add("hidden");
  $("admin-panel").classList.remove("hidden");
  $("btn-admin-logout").classList.remove("hidden");
  clearStats();
  $("btn-admin-posts").setAttribute("aria-pressed", "true");
  $("btn-admin-stats").setAttribute("aria-pressed", "false");
  hideCompose();
  await loadAdminPosts();
}

// The list endpoint pages at 50, so follow the cursor until every post (drafts and
// scheduled included) is in hand — the status tabs count the whole set.
async function loadAdminPosts() {
  showListError("");
  try {
    const all = [];
    let before = null;
    do {
      const qs = `status=all&limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`;
      const data = await api("GET", `/posts?${qs}`);
      all.push(...(data.posts || []));
      before = data.hasMore ? data.nextCursor : null;
    } while (before);
    adminPosts = all;
    loadFailed = false;
  } catch (err) {
    // Keep whatever was loaded before; never present a failed fetch as "no posts".
    console.error("loadAdminPosts:", err);
    loadFailed = true;
  }
  renderAdmin();
}

function renderAdmin() {
  const counts = { all: adminPosts.length, published: 0, draft: 0, scheduled: 0 };
  const rows = adminPosts.map((p) => ({ p, st: postPublishState(p) }));
  rows.forEach((r) => counts[r.st]++);

  $("admin-tabs").innerHTML = FILTERS.map(
    ([key, label]) =>
      `<button type="button" class="cat-tab${key === adminFilter ? " active" : ""}" data-filter="${key}" aria-pressed="${key === adminFilter}">${label}<span class="cat-count">${counts[key]}</span></button>`,
  ).join("");

  const shown = adminFilter === "all" ? rows : rows.filter((r) => r.st === adminFilter);
  const el = $("admin-post-list");
  if (loadFailed && !adminPosts.length) {
    el.innerHTML = `<div class="empty-msg admin-empty" role="status">could not load posts</div>
      <p class="admin-retry"><button type="button" class="pill-btn" data-action="retry">retry</button></p>`;
    return;
  }
  if (loadFailed) showListError("could not refresh posts — showing the last list");
  if (!shown.length) {
    el.innerHTML = `<div class="empty-msg admin-empty">${adminPosts.length ? "nothing here" : "no posts yet"}</div>`;
    return;
  }
  el.innerHTML = shown.map(rowHtml).join("");
}

function rowHtml({ p, st }) {
  const when =
    st === "draft"
      ? `draft · ${formatDate(p.createdAt)}`
      : st === "scheduled"
        ? `goes live ${formatDateTime(p.publishAt)}`
        : formatDate(p.createdAt);
  const id = escAttr(p.postId);
  return `
  <div class="admin-row">
    <span class="status-dot is-${st}" title="${st}"><span class="sr-only">${st}</span></span>
    <button type="button" class="admin-row-main" data-action="edit" data-postid="${id}">
      <span class="admin-row-title">${escHtml(p.title)}</span>
      <span class="admin-row-meta">${escHtml(p.category)} · ${escHtml(when)}</span>
    </button>
    <div class="admin-row-actions">
      <button type="button" class="ghost-btn" data-action="edit" data-postid="${id}">edit</button>
      <button type="button" class="ghost-btn ghost-btn-danger" data-action="delete" data-postid="${id}">delete</button>
    </div>
  </div>`;
}

export function initAdmin() {
  initStats();
  $("btn-admin-posts").addEventListener("click", () => leaveCompose(showAdminPanel));
  $("btn-admin-stats").addEventListener("click", () => leaveCompose(() => {
    hideCompose();
    $("admin-list-view").classList.add("hidden");
    $("btn-admin-posts").setAttribute("aria-pressed", "false");
    $("btn-admin-stats").setAttribute("aria-pressed", "true");
    void showStats();
  }));
  initCompose(loadAdminPosts, showListError);
  // In-view links (the header title) leave the admin view; guard unsaved compose.
  $("admin-view").addEventListener("click", (e) => {
    const link = e.target.closest("a[href]");
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    leaveCompose(() => {
      hideCompose();
      location.hash = link.getAttribute("href");
    });
  });
  $("btn-admin-logout").addEventListener("click", adminLogout);
  $("form-admin-login").addEventListener("submit", adminAuth);
  $("admin-token-input").addEventListener("input", () => showLoginError(false));
  $("admin-tabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-filter]");
    if (!tab) return;
    adminFilter = tab.dataset.filter;
    renderAdmin();
  });
  $("admin-post-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const id = btn.dataset.postid;
    if (btn.dataset.action === "retry") void loadAdminPosts();
    else if (btn.dataset.action === "edit") editPost(id);
    else if (btn.dataset.action === "delete") {
      const post = adminPosts.find((p) => p.postId === id);
      confirmDeletePost(id, post ? post.title : "");
    }
  });
}
