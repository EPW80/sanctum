import { state } from "./state.js";
import { api } from "./api.js";
import { CATEGORIES } from "./config.js";
import { postPublishState, toLocalDatetimeValue } from "./utils.js";
import { showConfirm } from "./confirm.js";
import { initAssistant, resetAssistant, assistantRunId } from "./compose-ai.js";
import {
  MAX_MEDIA,
  initComposeMedia,
  renderMediaTiles,
  setPreviewMode,
} from "./compose-media.js";

const $ = (id) => document.getElementById(id);

// Whether the post being edited was live when opened: "publish" for anything
// going live for the first time, "save" for an edit to a live post.
let wasPublished = false;
// The saved title of the post being edited, for the delete confirm (the title
// field may hold unsaved edits).
let editingTitle = "";

// === Compose ===
// A full view inside the admin panel: it replaces the post list while open.
export function showCompose(post) {
  state.editingId = post ? post.postId : null;
  resetAssistant(post?.aiRunId || null);
  // Legacy items have no fileId and carry inline base64 in `url`; re-send it as `data`.
  state.pendingMedia =
    post && post.media
      ? post.media.map((m) =>
          !m.fileId &&
          typeof m.url === "string" &&
          m.url.startsWith("data:")
            ? { id: m.id, type: m.type, data: m.url }
            : m,
        )
      : [];
  const st = post ? postPublishState(post) : "published";
  wasPublished = !!post && st === "published";
  editingTitle = post ? post.title : "";
  $("compose-title").textContent = post ? "edit post" : "new post";
  $("compose-post-title").value = post ? post.title : "";
  $("compose-category").value = post ? post.category : "note";
  $("compose-tags").value = post && post.tags ? post.tags.join(", ") : "";
  $("compose-content").value = post ? post.content : "";
  $("compose-status").value =
    st === "draft" ? "draft" : st === "scheduled" ? "schedule" : "now";
  $("compose-publish-at").value =
    st === "scheduled" ? toLocalDatetimeValue(post.publishAt) : "";
  $("compose-delete-row").classList.toggle("hidden", !post);
  clearError();
  syncStatus();
  setPreviewMode(false);
  renderMediaTiles();
  $("admin-list-view").classList.add("hidden");
  $("compose-section").classList.remove("hidden");
  window.scrollTo(0, 0);
  $("compose-post-title").focus();
}

export function hideCompose() {
  resetAssistant();
  state.editingId = null;
  state.pendingMedia = [];
  $("compose-section").classList.add("hidden");
  $("admin-list-view").classList.remove("hidden");
}

export async function editPost(postId) {
  try {
    const data = await api("GET", `/posts/${postId}`);
    showCompose(data.post);
  } catch (err) {
    alert("Failed to load post");
  }
}

// The status select drives the "goes live" row and the save button's label.
function syncStatus() {
  const status = $("compose-status").value;
  $("compose-schedule-row").classList.toggle("hidden", status !== "schedule");
  $("btn-save").textContent =
    status === "draft"
      ? "save draft"
      : status === "schedule"
        ? "schedule"
        : wasPublished
          ? "save"
          : "publish";
}

function showError(msg) {
  const errEl = $("compose-error");
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
}

function clearError() {
  $("compose-error").classList.add("hidden");
}

let onChange = async () => {};
let saving = false;

async function savePost() {
  if (saving) return;
  const title = $("compose-post-title").value.trim();
  const category = $("compose-category").value;
  const content = $("compose-content").value;
  clearError();

  if (!title) return showError("title is required");
  if (!content) return showError("content is required");

  let status = "published",
    publishAt = null;
  const sel = $("compose-status").value;
  if (sel === "draft") {
    status = "draft";
  } else if (sel === "schedule") {
    const v = $("compose-publish-at").value;
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime()))
      return showError("pick a valid publish date/time");
    publishAt = d.toISOString();
  }

  // The field's placeholder reads "#tags", so tolerate a leading # on each one.
  const tags = $("compose-tags")
    .value.split(",")
    .map((t) => t.trim().replace(/^#+/, "").trim())
    .filter(Boolean);

  const body = {
    title,
    category,
    content,
    status,
    publishAt,
    tags,
    media: state.pendingMedia.slice(0, MAX_MEDIA),
    aiRunId: assistantRunId(),
  };

  const btn = $("btn-save");
  saving = btn.disabled = true;
  try {
    if (state.editingId) {
      await api("PUT", `/posts/${state.editingId}`, body);
    } else {
      await api("POST", "/posts", body);
    }
    hideCompose();
    await onChange();
  } catch (err) {
    showError(err.message);
  } finally {
    saving = btn.disabled = false;
  }
}

export function confirmDeletePost(postId, title) {
  const opts = {
    heading: "Delete this post?",
    quote: title,
    text: `${title ? "and its" : "This post and its"} media will be removed for good. Reactions and views go with it.`,
    confirmLabel: "delete",
  };
  showConfirm(opts, async () => {
    try {
      await api("DELETE", `/posts/${postId}`);
      // Only leave compose if the deleted post is the one open in it.
      if (state.editingId === postId) hideCompose();
      await onChange();
    } catch (err) {
      alert(err.message);
    }
  });
}

// onSaved runs after a save or delete so the admin list can refresh. It is
// injected (rather than imported) so compose and admin don't import each other.
export function initCompose(onSaved) {
  onChange = onSaved;
  const catSelect = $("compose-category");
  CATEGORIES.forEach((c) => {
    const o = document.createElement("option");
    o.value = o.textContent = c;
    catSelect.appendChild(o);
  });
  catSelect.value = "note";
  initAssistant(syncStatus);
  initComposeMedia({ onEdit: clearError, onError: showError });
  // Validation messages go away as soon as any field is edited. The file input is
  // skipped: its change bubbles up after compose-media may have reported a
  // too-big/too-many error, and compose-media clears the slot itself first.
  const clearOnEdit = (e) => {
    if (e.target.id !== "media-file-input") clearError();
  };
  const section = $("compose-section");
  section.addEventListener("input", clearOnEdit);
  section.addEventListener("change", clearOnEdit);
  $("btn-new-post").addEventListener("click", () => showCompose());
  $("btn-save").addEventListener("click", savePost);
  $("compose-status").addEventListener("change", syncStatus);
  $("btn-cancel-compose").addEventListener("click", hideCompose);
  $("compose-delete-btn").addEventListener("click", () => {
    if (state.editingId) confirmDeletePost(state.editingId, editingTitle);
  });
}
