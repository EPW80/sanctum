import { state } from "./state.js";
import { renderMarkdown } from "./markdown.js";
import { genId, mediaTypeHtml } from "./utils.js";

// === Compose: write/preview toggle and media tiles ===
export const MAX_MEDIA = 10;
const MAX_BYTES = 12 * 1024 * 1024;
// Mirrors the server's SAFE_MEDIA_TYPE: SVG and other scriptable types are refused.
const SAFE_TYPE = /^(image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i;

// Set by initComposeMedia: onEdit runs on any media change (so compose can clear
// its validation message), onError shows a message in compose's error slot.
let onEdit = () => {};
let onError = () => {};

// --- Write / preview ---
export function setPreviewMode(preview) {
  document.getElementById("compose-write").classList.toggle("hidden", preview);
  const out = document.getElementById("compose-preview");
  out.classList.toggle("hidden", !preview);
  if (preview) {
    const src = document.getElementById("compose-content").value;
    // renderMarkdown escapes its input, so user content stays inert here.
    out.innerHTML = src.trim()
      ? renderMarkdown(src)
      : `<p class="compose-preview-empty">nothing to preview yet</p>`;
  }
  document.querySelectorAll(".compose-mode [data-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", String((b.dataset.mode === "preview") === preview));
  });
}

// --- Media tiles ---
function tileHtml(m, i) {
  const inner =
    mediaTypeHtml(m.type, m.data || m.url, "preview") ||
    `<div class="media-type-icon">?</div>`;
  return `<div class="media-tile">${inner}<button type="button" class="media-remove" data-index="${i}" aria-label="remove media ${i + 1}">✕</button></div>`;
}

export function renderMediaTiles() {
  const el = document.getElementById("media-preview");
  const n = state.pendingMedia.length;
  const add =
    n < MAX_MEDIA
      ? `<button type="button" class="media-add" id="media-add"><span aria-hidden="true">+</span>media</button>`
      : "";
  el.innerHTML = `${state.pendingMedia.map(tileHtml).join("")}${add}<span class="media-count">images, audio, video · 12MB each · ${n}/${MAX_MEDIA}</span>`;
}

function removeMedia(idx) {
  state.pendingMedia.splice(idx, 1);
  onEdit();
  renderMediaTiles();
}

function handleMediaUpload(e) {
  const files = Array.from(e.target.files);
  e.target.value = "";
  onEdit();
  const room = MAX_MEDIA - state.pendingMedia.length;
  if (files.length > room)
    onError(`only ${MAX_MEDIA} media per post — ${files.length - Math.max(room, 0)} skipped`);
  files.slice(0, Math.max(room, 0)).forEach((file) => {
    if (!SAFE_TYPE.test(file.type)) return onError(`${file.name}: unsupported file type`);
    if (file.size > MAX_BYTES) return onError(`${file.name} exceeds 12MB limit`);
    const reader = new FileReader();
    reader.onload = () => {
      // Re-check: two quick picks can both pass the room check before either loads.
      if (state.pendingMedia.length >= MAX_MEDIA) return;
      state.pendingMedia.push({ id: genId("media"), type: file.type, data: reader.result });
      renderMediaTiles();
    };
    reader.readAsDataURL(file);
  });
}

export function initComposeMedia(hooks) {
  onEdit = hooks.onEdit;
  onError = hooks.onError;
  document.querySelector(".compose-mode").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode]");
    if (btn) setPreviewMode(btn.dataset.mode === "preview");
  });
  document
    .getElementById("media-file-input")
    .addEventListener("change", handleMediaUpload);
  document.getElementById("media-preview").addEventListener("click", (e) => {
    if (e.target.closest("#media-add")) {
      document.getElementById("media-file-input").click();
      return;
    }
    const btn = e.target.closest(".media-remove");
    if (btn) removeMedia(parseInt(btn.dataset.index, 10));
  });
}
