import { api } from "./api.js";
import { setToken, saveSession, clearSession } from "./auth.js";
import { escHtml, escAttr, formatDate, formatDateTime, postPublishState } from "./utils.js";
import { initCompose, hideCompose, editPost, confirmDeletePost } from "./compose.js";

// === Admin Auth ===
async function adminAuth(e) {
  e.preventDefault();
  const input = document.getElementById("admin-token-input");
  const errEl = document.getElementById("admin-login-error");
  errEl.classList.add("hidden");
  const token = input.value.trim();
  if (!token) return false;
  setToken(token);
  try {
    await api("GET", "/auth/check");
    saveSession();
    showAdminPanel();
  } catch {
    clearSession();
    errEl.textContent = "invalid token";
    errEl.classList.remove("hidden");
  }
  return false;
}

function adminLogout() {
  clearSession();
  location.hash = "#/";
}

export async function showAdminPanel() {
  document.getElementById("admin-login").classList.add("hidden");
  document.getElementById("admin-panel").classList.remove("hidden");
  hideCompose();
  await loadAdminPosts();
}

async function loadAdminPosts() {
  try {
    const data = await api("GET", "/posts?status=all");
    renderAdminPosts(data.posts || []);
  } catch (err) {
    console.error("loadAdminPosts:", err);
    renderAdminPosts([]);
  }
}

function renderAdminPosts(posts) {
  const el = document.getElementById("admin-post-list");
  if (!posts.length) {
    el.innerHTML = `<div class="empty-msg" style="padding:40px 0">no posts yet</div>`;
    return;
  }
  el.innerHTML = posts
    .map((p) => {
      const st = postPublishState(p);
      const badge =
        st === "draft"
          ? `<span class="status-badge status-draft">draft</span>`
          : st === "scheduled"
            ? `<span class="status-badge status-scheduled">scheduled · ${escHtml(formatDateTime(p.publishAt))}</span>`
            : "";
      return `
  <div class="admin-post-item">
    <div class="admin-post-info">
      <h3>${escHtml(p.title)}</h3>
      <span>${escHtml(p.category)} · ${formatDate(p.createdAt)}${badge ? " · " : ""}${badge}</span>
    </div>
    <div class="admin-post-actions">
      <button class="btn btn-sm" data-action="edit" data-postid="${escAttr(p.postId)}">edit</button>
      <button class="btn btn-sm btn-danger" data-action="delete" data-postid="${escAttr(p.postId)}">delete</button>
    </div>
  </div>
`;
    })
    .join("");
}

export function initAdmin() {
  initCompose(loadAdminPosts);
  document
    .getElementById("btn-admin-logout")
    .addEventListener("click", adminLogout);
  document
    .getElementById("form-admin-login")
    .addEventListener("submit", adminAuth);
  document
    .getElementById("admin-post-list")
    .addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const id = btn.dataset.postid;
      if (btn.dataset.action === "edit") editPost(id);
      else if (btn.dataset.action === "delete") confirmDeletePost(id);
    });
}
