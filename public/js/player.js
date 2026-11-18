import { escHtml, escAttr, clockTime } from "./utils.js";
import { queueStep } from "./music-data.js";

let audio, queue = [], index = -1, generation = 0;
let status = "";
const bindings = new Map();
const $ = (id) => document.getElementById(id);
const current = () => queue[index];

function renderQueue() {
  $("queue-list").innerHTML = queue.map((track, i) => `<li><button data-queue-index="${i}" class="${i === index ? "is-current" : ""}" ${i === index ? 'aria-current="true"' : ""}><span>${i === index ? "♫" : i + 1}</span><span><strong>${escHtml(track.title)}</strong><small>${escHtml(track.artist)}</small></span><span>${clockTime(track.duration)}</span></button></li>`).join("") || '<li class="queue-empty">Choose a track to start your queue.</li>';
}

function sync() {
  if (!audio) return;
  const track = current();
  const playing = track && !audio.paused;
  $("player-play").disabled = !track;
  $("player-play").textContent = playing ? "Ⅱ" : "▶";
  $("player-play").setAttribute("aria-label", playing ? "Pause" : "Play");
  $("player-prev").disabled = queueStep(index, -1, queue.length) === null;
  $("player-next").disabled = queueStep(index, 1, queue.length) === null;
  $("player-status").textContent = status;
  $("player-mute").setAttribute("aria-label", audio.muted ? "Unmute" : "Mute");
  $("player-mute").textContent = audio.muted ? "◖×" : "◖))";
  $("player-volume").value = String(audio.muted ? 0 : audio.volume);
  const duration = Number.isFinite(audio.duration) ? audio.duration : track?.duration;
  const percent = duration > 0 ? audio.currentTime / duration * 100 : 0;
  $("player-elapsed").textContent = clockTime(audio.currentTime || 0);
  $("player-duration").textContent = clockTime(duration);
  $("player-seek").value = String(percent);
  $("player-seek").disabled = !(Number.isFinite(audio.duration) && audio.duration > 0);
  // `timeupdate` fires several times per second during playback, so keep this
  // scoped to the mounted views instead of scanning the whole document (which
  // also contains hidden archive/admin views), and look titles up by key once
  // instead of re-searching every bound track per button.
  const byKey = new Map();
  for (const [root, tracks] of bindings) {
    if (!root.isConnected) { bindings.delete(root); continue; }
    for (const t of tracks) if (!byKey.has(t.key)) byKey.set(t.key, t);
    for (const button of root.querySelectorAll("[data-track]")) {
      const active = button.dataset.track === track?.key;
      button.classList.toggle("is-playing", !!(active && playing));
      button.setAttribute("aria-pressed", String(!!(active && playing)));
      const title = byKey.get(button.dataset.track)?.title || track?.title || "track";
      button.setAttribute("aria-label", `${active && playing ? "Pause" : "Play"} ${title}`);
      button.textContent = button.dataset.playLabel ? (active && playing ? "Ⅱ Pause" : `▶ ${button.dataset.playLabel}`) : active && playing ? "Ⅱ" : "▶";
    }
    for (const seek of root.querySelectorAll("[data-seek-track]")) {
      const active = seek.dataset.seekTrack === track?.key;
      seek.disabled = !active || !(audio.duration > 0);
      seek.value = active ? String(percent) : "0";
      seek.style.setProperty("--pct", `${active ? percent : 0}%`);
      seek.closest(".audio-card")?.style.setProperty("--progress", `${active ? percent : 0}%`);
    }
    for (const time of root.querySelectorAll("[data-time-track]")) {
      if (time.dataset.timeTrack === track?.key) time.textContent = clockTime(duration);
    }
  }
}

async function resume() {
  if (!current()) return;
  const ticket = generation;
  status = "Loading audio…"; sync();
  try {
    if (audio.error) { audio.load(); }
    await audio.play();
    if (ticket === generation) { status = ""; sync(); }
  } catch (error) {
    if (ticket !== generation || error.name === "AbortError") return;
    status = "Could not play this audio. Press play to retry or choose another track.";
    sync();
  }
}

function choose(next) {
  const track = queue[next];
  if (!track) return;
  generation++; index = next; audio.pause();
  audio.src = track.url;
  $("player-title").textContent = track.title;
  $("player-artist").textContent = track.artist;
  $("player-track").href = `#/post/${track.postId}`;
  const art = $("player-track").querySelector(".player-art");
  art.innerHTML = track.artwork ? `<img src="${escAttr(track.artwork)}" alt="" />` : "♪";
  renderQueue();
  void resume();
}

export function bindTrackControls(root, tracks) {
  // Rebinding a rerendered root replaces its collection without touching the queue.
  if (!bindings.has(root)) {
    root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-track]");
      if (!button) return;
      const collection = bindings.get(root) || [];
      const selected = collection.findIndex((track) => track.key === button.dataset.track);
      if (selected < 0) return;
      if (current()?.key === button.dataset.track) {
        if (audio.paused) void resume(); else audio.pause();
        return;
      }
      queue = collection.slice();
      choose(selected);
    });
    root.addEventListener("input", (event) => {
      if (event.target.matches("[data-seek-track]") && event.target.dataset.seekTrack === current()?.key) seekTo(event.target.value);
    });
  }
  bindings.set(root, tracks);
  sync();
}

function seekTo(value) {
  if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = Number(value) / 100 * audio.duration;
  sync();
}

export function audioCard(track) {
  const bars = track.peaks?.length ? `<div class="waveform" aria-hidden="true">${track.peaks.map((p) => `<i style="height:${Math.max(4, Math.round(p * 100))}%"></i>`).join("")}</div>` : "";
  return `<div class="audio-card"><button class="audio-play" type="button" data-track="${escAttr(track.key)}" aria-label="Play ${escAttr(track.title)}">▶</button><div class="audio-body"><span class="audio-title">${escHtml(track.title)}</span>${bars}<input type="range" class="audio-track" data-seek-track="${escAttr(track.key)}" min="0" max="100" step=".1" value="0" aria-label="Seek ${escAttr(track.title)}" disabled /></div><span class="audio-time" data-time-track="${escAttr(track.key)}">${clockTime(track.duration)}</span></div>`;
}

export function initPlayer() {
  audio = $("global-audio");
  for (const event of ["play", "pause", "timeupdate", "loadedmetadata", "durationchange", "volumechange"]) audio.addEventListener(event, sync);
  audio.addEventListener("playing", () => { status = ""; sync(); });
  audio.addEventListener("waiting", () => { status = "Buffering…"; sync(); });
  audio.addEventListener("error", () => { status = "Audio unavailable. Press play to retry or choose another track."; sync(); });
  audio.addEventListener("ended", () => {
    const next = queueStep(index, 1, queue.length);
    if (next !== null) choose(next);
    else { status = "You’re all caught up. Explore more tracks."; sync(); }
  });
  $("player-play").onclick = () => { if (audio.paused) void resume(); else audio.pause(); };
  $("player-prev").onclick = () => { const next = queueStep(index, -1, queue.length); if (next !== null) choose(next); };
  $("player-next").onclick = () => { const next = queueStep(index, 1, queue.length); if (next !== null) choose(next); };
  $("player-seek").oninput = (e) => seekTo(e.target.value);
  $("player-volume").oninput = (e) => { audio.volume = Number(e.target.value); audio.muted = false; };
  $("player-mute").onclick = () => { audio.muted = !audio.muted; };
  const showQueue = (show) => {
    $("player-queue").classList.toggle("hidden", !show);
    $("player-queue-toggle").setAttribute("aria-expanded", String(show));
    if (show) $("player-queue-close").focus(); else $("player-queue-toggle").focus();
  };
  $("player-queue-toggle").onclick = () => showQueue($("player-queue").classList.contains("hidden"));
  $("player-queue-close").onclick = () => showQueue(false);
  $("player-queue").onkeydown = (e) => { if (e.key === "Escape") showQueue(false); };
  $("queue-list").onclick = (e) => { const button = e.target.closest("[data-queue-index]"); if (button) choose(Number(button.dataset.queueIndex)); };
  renderQueue(); sync();
}
