// Entry point. storage-migration MUST stay the first import: it rewrites legacy
// exxk_* keys to sanctum_* before any other module reads storage.
import "./storage-migration.js";
import { route, cameFromBoard, lastBoardHash } from "./router.js";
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
document.getElementById("global-search").addEventListener("submit", (event) => {
  event.preventDefault();
  const q = document.getElementById("global-search-input").value.trim();
  location.hash = q ? `#/tracks?q=${encodeURIComponent(q)}` : "#/tracks";
});
initBoard(route);
initPost({ cameFromBoard, lastBoardHash });
initAdmin();
initConfirm();
initTip();

route();
