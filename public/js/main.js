// Entry point. storage-migration MUST stay the first import: it rewrites legacy
// exxk_* keys to sanctum_* before any other module reads storage.
import "./storage-migration.js";
import { route, cameFromBoard, lastBoardHash } from "./router.js";
import { getToken } from "./auth.js";
import { initPlayer } from "./player.js";
import { initBoard } from "./board.js";
import { initPost } from "./post.js";
import { initAdmin } from "./admin.js";
import { initConfirm } from "./confirm.js";
import { initTip } from "./tip.js";

history.scrollRestoration = "manual";
initPlayer();
window.addEventListener("hashchange", route);
document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("main-content").focus();
});
const searchToggle = document.getElementById("search-toggle");
const searchForm = document.getElementById("global-search");
searchToggle.addEventListener("click", () => {
  const show = searchForm.classList.contains("hidden");
  searchForm.classList.toggle("hidden", !show);
  searchToggle.setAttribute("aria-expanded", String(show));
  if (show) document.getElementById("global-search-input").focus();
});
searchForm.addEventListener("keydown", (event) => {
  if (event.key === "Escape") { searchForm.classList.add("hidden"); searchToggle.setAttribute("aria-expanded", "false"); searchToggle.focus(); }
});
const syncSession = () => document.querySelectorAll('a[href="#/admin/upload"]').forEach((link) => link.classList.toggle("hidden", !getToken()));
window.addEventListener("sanctum-session", syncSession);
syncSession();
document.getElementById("global-search").addEventListener("submit", (event) => {
  event.preventDefault();
  const q = document.getElementById("global-search-input").value.trim();
  const params = new URLSearchParams(location.hash.startsWith("#/tracks") ? location.hash.split("?")[1] || "" : "");
  if (q) params.set("q", q); else params.delete("q");
  location.hash = `#/tracks${params.size ? `?${params}` : ""}`;
});
initBoard(route);
initPost({ cameFromBoard, lastBoardHash });
initAdmin();
initConfirm();
initTip();

route();
