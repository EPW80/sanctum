import { state } from "./state.js";
import { renderMarkdown } from "./markdown.js";
import { waveformPeaks } from "./music-data.js";
import { genId, mediaTypeHtml, escAttr, escHtml } from "./utils.js";

// === Compose: write/preview toggle and media tiles ===
export const MAX_MEDIA = 10;
const MAX_BYTES = 12 * 1024 * 1024;
let previewUrls = [];
let mediaGeneration = 0;
export function clearMediaPreviews() {
  mediaGeneration++;
  previewUrls.forEach((url) => URL.revokeObjectURL(url));
  previewUrls = [];
}
// Mirrors the server's SAFE_MEDIA_TYPE: SVG and other scriptable types are refused.
const SAFE_TYPE = /^(image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i;

// Set by initComposeMedia: onEdit runs on any media action (so compose can clear
// its validation message), onChange only when an item is actually added or
// removed, and onError shows a message in compose's error slot.
let onEdit = () => {};
let onChange = () => {};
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
  return `<div class="media-tile" title="${escAttr(m.file?.name || m.type)}">${inner}${m.file ? `<span class="media-name">${escHtml(m.file.name)}</span>` : ""}<button type="button" class="media-remove" data-index="${i}" aria-label="remove media ${i + 1}">✕</button></div>`;
}

export function renderMediaTiles() {
  const el = document.getElementById("media-preview");
  const n = state.pendingMedia.length;
  const add =
    n < MAX_MEDIA
      ? `<button type="button" class="media-add" id="media-add"><span aria-hidden="true">+</span>media</button>`
      : "";
  el.innerHTML = `${state.pendingMedia.map(tileHtml).join("")}${add}<span class="media-count">audio · 100MB / images, video · 12MB · ${n}/${MAX_MEDIA}</span>`;
}

function discardMedia(idx) {
  const [item] = state.pendingMedia.splice(idx, 1);
  if (item?.file && item.url) {
    URL.revokeObjectURL(item.url);
    previewUrls = previewUrls.filter((url) => url !== item.url);
  }
}

function removeMedia(idx) {
  discardMedia(idx);
  onEdit();
  onChange();
  renderMediaTiles();
}

function handleMediaUpload(e, kind = null) {
  if (e.target.disabled) return;
  const files = Array.from(e.target.files);
  e.target.value = "";
  onEdit();
  if (kind && files.length) {
    const file = files[0];
    const max = kind === "audio/" ? 100 * 1024 * 1024 : MAX_BYTES;
    if (!file.type.startsWith(kind) || !SAFE_TYPE.test(file.type)) return onError(`${file.name}: unsupported file type`);
    if (file.size > max) return onError(`${file.name} exceeds ${kind === "audio/" ? "100" : "12"}MB limit`);
    const previous = state.pendingMedia.findIndex((m) => m.type.startsWith(kind));
    if (previous >= 0) discardMedia(previous);
  }
  const room = MAX_MEDIA - state.pendingMedia.length;
  if (files.length > room)
    onError(`only ${MAX_MEDIA} media per post — ${files.length - Math.max(room, 0)} skipped`);
  files.slice(0, Math.max(room, 0)).forEach((file) => {
    if (!SAFE_TYPE.test(file.type)) return onError(`${file.name}: unsupported file type`);
    const max = file.type.startsWith("audio/") ? 100 * 1024 * 1024 : MAX_BYTES;
    if (file.size > max) return onError(`${file.name} exceeds ${file.type.startsWith("audio/") ? "100" : "12"}MB limit`);
    const url = URL.createObjectURL(file);
    previewUrls.push(url);
    const item = { id: genId("media"), type: file.type, file, url };
    state.pendingMedia.push(item);
    if (file.type.startsWith("audio/") && !state.editingId) document.getElementById("compose-category").value = "sound";
    onChange();
    renderMediaTiles();
    if (file.type.startsWith("audio/")) void readAudioMetadata(item, mediaGeneration);
  });
}

async function readAudioMetadata(item, generation) {
  // A large decoded recording can be hundreds of MB. Playback never depends on
  // waveform extraction; keep the standard seek bar for large/unsupported files.
  if (item.file.size > 32 * 1024 * 1024 || !window.AudioContext) return;
  let context;
  try {
    context = new AudioContext();
    const decoded = await context.decodeAudioData(await item.file.arrayBuffer());
    if (generation !== mediaGeneration || !state.pendingMedia.includes(item)) return;
    item.duration = decoded.duration;
    item.peaks = waveformPeaks(decoded.getChannelData(0));
  } catch { /* Optional metadata: unsupported formats still upload normally. */ }
  finally { if (context) await context.close().catch(() => {}); }
}

export function initComposeMedia(hooks) {
  onEdit = hooks.onEdit;
  onChange = hooks.onChange || onChange;
  onError = hooks.onError;
  for (const [button, input, kind] of [["choose-audio", "audio-file-input", "audio/"], ["choose-artwork", "artwork-file-input", "image/"]]) {
    document.getElementById(button).onclick = () => document.getElementById(input).click();
    document.getElementById(input).onchange = (event) => handleMediaUpload(event, kind);
  }
  const zone = document.getElementById("track-dropzone");
  zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-dragging"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("is-dragging"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault(); zone.classList.remove("is-dragging");
    if (document.getElementById("audio-file-input").disabled) return;
    for (const file of event.dataTransfer.files) handleMediaUpload({ target: { files: [file], value: "" } }, file.type.startsWith("audio/") ? "audio/" : "image/");
  });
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
