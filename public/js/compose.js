import { state } from "./state.js";
import { api } from "./api.js";
import { CATEGORIES } from "./config.js";
import { genId, mediaTypeHtml, postPublishState, toLocalDatetimeValue } from "./utils.js";
import { showConfirm } from "./confirm.js";

// === Compose ===
export function showCompose(post) {
  state.editingId = post ? post.postId : null;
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
  document.getElementById("compose-title").textContent = post
    ? "edit post"
    : "new post";
  document.getElementById("compose-post-title").value = post
    ? post.title
    : "";
  document.getElementById("compose-category").value = post
    ? post.category
    : "note";
  document.getElementById("compose-tags").value =
    post && post.tags ? post.tags.join(", ") : "";
  document.getElementById("compose-content").value = post
    ? post.content
    : "";
  const statusSel = document.getElementById("compose-status");
  const pubAtInput = document.getElementById("compose-publish-at");
  const st = post ? postPublishState(post) : "published";
  statusSel.value =
    st === "draft" ? "draft" : st === "scheduled" ? "schedule" : "now";
  pubAtInput.value =
    st === "scheduled" ? toLocalDatetimeValue(post.publishAt) : "";
  pubAtInput.classList.toggle("hidden", statusSel.value !== "schedule");
  document
    .getElementById("compose-delete-btn")
    .classList.toggle("hidden", !post);
  document.getElementById("compose-error").classList.add("hidden");
  renderMediaPreview();
  document.getElementById("compose-section").classList.remove("hidden");
  document.getElementById("compose-post-title").focus();
}

export function hideCompose() {
  state.editingId = null;
  state.pendingMedia = [];
  document.getElementById("compose-section").classList.add("hidden");
}

export async function editPost(postId) {
  try {
    const data = await api("GET", `/posts/${postId}`);
    showCompose(data.post);
  } catch (err) {
    alert("Failed to load post");
  }
}

function renderMediaPreview() {
  const el = document.getElementById("media-preview");
  if (!state.pendingMedia.length) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = state.pendingMedia
    .map(
      (m, i) =>
        `<div class="media-preview-item">${mediaTypeHtml(m.type, m.data || m.url, "preview")}<button class="media-remove" data-index="${i}">✕</button></div>`,
    )
    .join("");
}

function removeMedia(idx) {
  state.pendingMedia.splice(idx, 1);
  renderMediaPreview();
}

function handleMediaUpload(e) {
  const files = Array.from(e.target.files);
  files.forEach((file) => {
    if (file.size > 12 * 1024 * 1024)
      return alert(`${file.name} exceeds 12MB limit`);
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingMedia.push({
        id: genId("media"),
        type: file.type,
        data: reader.result,
      });
      renderMediaPreview();
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
}

let onChange = async () => {};

async function savePost() {
  const title = document
    .getElementById("compose-post-title")
    .value.trim();
  const category = document.getElementById("compose-category").value;
  const content = document.getElementById("compose-content").value;
  const errEl = document.getElementById("compose-error");
  errEl.classList.add("hidden");

  if (!title) {
    errEl.textContent = "title is required";
    errEl.classList.remove("hidden");
    return;
  }
  if (!content) {
    errEl.textContent = "content is required";
    errEl.classList.remove("hidden");
    return;
  }

  let status = "published",
    publishAt = null;
  const sel = document.getElementById("compose-status").value;
  if (sel === "draft") {
    status = "draft";
  } else if (sel === "schedule") {
    const v = document.getElementById("compose-publish-at").value;
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) {
      errEl.textContent = "pick a valid publish date/time";
      errEl.classList.remove("hidden");
      return;
    }
    publishAt = d.toISOString();
  }

  const tags = document
    .getElementById("compose-tags")
    .value.split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const body = {
    title,
    category,
    content,
    status,
    publishAt,
    tags,
    media: state.pendingMedia.slice(0, 10),
  };

  try {
    if (state.editingId) {
      await api("PUT", `/posts/${state.editingId}`, body);
    } else {
      await api("POST", "/posts", body);
    }
    hideCompose();
    await onChange();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  }
}

export function confirmDeletePost(postId) {
  showConfirm("delete this post?", async () => {
    try {
      await api("DELETE", `/posts/${postId}`);
      hideCompose();
      await onChange();
    } catch (err) {
      alert(err.message);
    }
  });
}

function deleteEditingPost() {
  if (state.editingId) confirmDeletePost(state.editingId);
}

// onSaved runs after a save or delete so the admin list can refresh. It is
// injected (rather than imported) so compose and admin don't import each other.
export function initCompose(onSaved) {
  onChange = onSaved;
  const catSelect = document.getElementById("compose-category");
  CATEGORIES.forEach((c) => {
    const o = document.createElement("option");
    o.value = o.textContent = c;
    catSelect.appendChild(o);
  });
  catSelect.value = "note";
  document
    .getElementById("btn-new-post")
    .addEventListener("click", () => showCompose());
  document
    .getElementById("media-upload-area")
    .addEventListener("click", () =>
      document.getElementById("media-file-input").click(),
    );
  document
    .getElementById("media-file-input")
    .addEventListener("change", handleMediaUpload);
  document.getElementById("btn-save").addEventListener("click", savePost);
  document
    .getElementById("compose-status")
    .addEventListener("change", (e) => {
      document
        .getElementById("compose-publish-at")
        .classList.toggle("hidden", e.target.value !== "schedule");
    });
  document
    .getElementById("btn-cancel-compose")
    .addEventListener("click", hideCompose);
  document
    .getElementById("compose-delete-btn")
    .addEventListener("click", deleteEditingPost);
  document
    .getElementById("media-preview")
    .addEventListener("click", (e) => {
      const btn = e.target.closest(".media-remove");
      if (!btn) return;
      removeMedia(parseInt(btn.dataset.index, 10));
    });
}
