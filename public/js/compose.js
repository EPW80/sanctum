import { state } from "./state.js";
import { api } from "./api.js";
import { uploadPost } from "./upload.js";
import { CATEGORIES } from "./config.js";
import { postPublishState, toLocalDatetimeValue } from "./utils.js";
import { showConfirm } from "./confirm.js";
import { initAssistant, resetAssistant, assistantRunId } from "./compose-ai.js";
import {
  MAX_MEDIA,
  clearMediaPreviews,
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
// True once anything in the open compose view changes; cleared on open and save.
let dirty = false;

// === Compose ===
// A full view inside the admin panel: it replaces the post list while open.
export function showCompose(post) {
  clearMediaPreviews();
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
  $("compose-title").textContent = post ? "edit upload" : "new upload";
  $("compose-artist").value = post?.artist || "sanctum";
  $("compose-post-title").value = post ? post.title : "";
  $("compose-category").value = post ? post.category : "note";
  $("compose-tags").value = post && post.tags ? post.tags.join(", ") : "";
  $("compose-content").value = post ? post.content : "";
  $("compose-status").value =
    st === "draft" ? "draft" : st === "scheduled" ? "schedule" : "now";
  $("compose-publish-at").value =
    st === "scheduled" ? toLocalDatetimeValue(post.publishAt) : "";
  $("compose-delete-row").classList.toggle("hidden", !post);
  dirty = false;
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
  if (saving) return;
  clearMediaPreviews();
  dirty = false;
  resetAssistant();
  state.editingId = null;
  state.pendingMedia = [];
  $("compose-section").classList.add("hidden");
  $("admin-list-view").classList.remove("hidden");
}

export const isComposeDirty = () =>
  dirty && !$("compose-section").classList.contains("hidden");

// Runs `proceed` straight away, or after the author confirms throwing away
// unsaved edits. Every in-app way out of compose goes through here.
export function leaveCompose(proceed) {
  if (saving) { showError("Cancel the current upload before leaving the editor."); return; }
  const open = !$("compose-section").classList.contains("hidden");
  if (!open || !dirty) return proceed();
  showConfirm(
    {
      heading: "Discard changes?",
      text: "Your edits to this post haven't been saved.",
      confirmLabel: "discard",
    },
    () => {
      activeUpload?.abort();
      dirty = false;
      proceed();
    },
  );
}

export async function editPost(postId) {
  try {
    const data = await api("GET", `/posts/${encodeURIComponent(postId)}`);
    showCompose(data.post);
  } catch (err) {
    onListError(`could not open post: ${err.message}`);
  }
}

// The status select drives the "goes live" row and the save button's label.
function syncStatus() {
  const status = $("compose-status").value;
  document.querySelectorAll('[name="publish-mode"]').forEach((radio) => { radio.checked = radio.value === status; });
  $("compose-save-state").textContent = saving ? "saving…" : dirty ? "unsaved changes" : state.editingId ? "saved" : "not saved yet";
  $("compose-schedule-row").classList.toggle("hidden", status !== "schedule");
  $("btn-save").textContent =
    status === "draft"
      ? "save draft"
      : status === "schedule"
        ? "schedule →"
        : wasPublished
          ? "save"
          : "publish →";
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
let onListError = () => {};
let saving = false;
let activeUpload = null;

async function savePost() {
  if (saving) return;
  const title = $("compose-post-title").value.trim();
  const category = $("compose-category").value;
  const content = $("compose-content").value;
  clearError();

  if (!title) return showError("title is required");
  if (!content && !state.pendingMedia.some((m) => m.type.startsWith("audio/"))) return showError("content is required");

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
    artist: $("compose-artist").value.trim() || "sanctum",
    content,
    status,
    publishAt,
    tags,
    media: state.pendingMedia.slice(0, MAX_MEDIA),
    aiRunId: assistantRunId(),
  };

  const btn = $("btn-save");
  saving = true;
  syncStatus();
  const controls = [...$("compose-section").querySelectorAll("input, textarea, select, button")].filter((el) => el.id !== "upload-cancel");
  const disabled = controls.map((el) => el.disabled);
  controls.forEach((el) => { el.disabled = true; });
  let saved = false;
  try {
    const path = state.editingId ? `/posts/${state.editingId}` : "/posts";
    const method = state.editingId ? "PUT" : "POST";
    if (body.media.some((m) => m.file)) {
      $("upload-status").classList.remove("hidden");
      $("upload-progress").value = 0;
      $("upload-label").textContent = "Uploading…";
      activeUpload = uploadPost(method, path, body, (percent) => {
        $("upload-progress").value = percent;
        $("upload-label").textContent = percent === 100 ? "Saving track…" : `Uploading ${percent}%`;
      });
      await activeUpload.promise;
    } else {
      await api(method, path, body);
    }
    dirty = false;
    saved = true;
  } catch (err) {
    showError(err.message);
  } finally {
    saving = false;
    syncStatus();
    activeUpload = null;
    controls.forEach((el, i) => { el.disabled = disabled[i]; });
    btn.disabled = false;
    $("upload-status").classList.add("hidden");
  }
  if (saved) { hideCompose(); await onChange(); }
}

export function confirmDeletePost(postId, title) {
  const opts = {
    heading: "delete this post?",
    quote: title,
    text: `${title ? "and its" : "This post and its"} media will be removed for good. Reactions and views go with it.`,
    confirmLabel: "delete",
  };
  showConfirm(opts, async () => {
    try {
      await api("DELETE", `/posts/${encodeURIComponent(postId)}`);
      // Only leave compose if the deleted post is the one open in it.
      if (state.editingId === postId) hideCompose();
      await onChange();
    } catch (err) {
      if (state.editingId === postId) showError(`delete failed: ${err.message}`);
      else onListError(`delete failed: ${err.message}`);
    }
  });
}

// onSaved runs after a save or delete so the admin list can refresh; onError
// reports failures that happen while the list (not compose) is showing. Both are
// injected (rather than imported) so compose and admin don't import each other.
export function initCompose(onSaved, onError) {
  onChange = onSaved;
  onListError = onError;
  const catSelect = $("compose-category");
  CATEGORIES.forEach((c) => {
    const o = document.createElement("option");
    o.value = o.textContent = c;
    catSelect.appendChild(o);
  });
  catSelect.value = "note";
  $("schedule-timezone").textContent = `(${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
  // An assistant draft is written into the fields directly (no input event), so
  // it marks compose dirty itself.
  initAssistant(() => {
    dirty = true;
    syncStatus();
  });
  // Only media actually added or removed counts as unsaved; a pick that is
  // rejected (wrong type, too big, over the limit) leaves the post unchanged.
  initComposeMedia({
    onEdit: clearError,
    onChange: () => {
      dirty = true;
      syncStatus();
    },
    onError: showError,
  });
  // Validation messages go away as soon as any field is edited. The file input is
  // skipped: its change bubbles up after compose-media may have reported a
  // too-big/too-many error, and compose-media clears the slot itself first.
  const clearOnEdit = (e) => {
    if (["media-file-input", "audio-file-input", "artwork-file-input"].includes(e.target.id)) return;
    if (e.target.name === "publish-mode") $("compose-status").value = e.target.value;
    dirty = true;
    syncStatus();
    clearError();
  };
  const section = $("compose-section");
  section.addEventListener("input", clearOnEdit);
  section.addEventListener("change", clearOnEdit);

  $("btn-save").addEventListener("click", savePost);
  $("upload-cancel").addEventListener("click", () => activeUpload?.abort());
  $("compose-status").addEventListener("change", syncStatus);
  $("btn-cancel-compose").addEventListener("click", () => leaveCompose(hideCompose));
  // Cmd/Ctrl+S saves from anywhere in the compose view.
  section.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      savePost();
    }
  });
  // Reload / tab close while dirty gets the browser's own "leave site?" prompt.
  window.addEventListener("beforeunload", (e) => {
    if (!dirty || section.classList.contains("hidden")) return;
    e.preventDefault();
    e.returnValue = "";
  });
  $("compose-delete-btn").addEventListener("click", () => {
    if (state.editingId) confirmDeletePost(state.editingId, editingTitle);
  });
}
