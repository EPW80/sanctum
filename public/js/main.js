// Entry point. storage-migration MUST stay the first import: it rewrites legacy
// exxk_* keys to sanctum_* before any other module reads storage.
import "./storage-migration.js";
import { route, cameFromBoard, lastBoardHash } from "./router.js";
import { toggleTheme, toggleMoon, toggleSun } from "./theme.js";
import { initBoard } from "./board.js";
import { initPost } from "./post.js";
import { initAdmin } from "./admin.js";
import { initConfirm } from "./confirm.js";
import { initTip } from "./tip.js";

window.addEventListener("hashchange", route);
route();

document.addEventListener("click", (e) => {
  if (e.target.closest("#btn-theme-board, #btn-theme-admin, #btn-theme-post"))
    toggleTheme();
  if (e.target.closest("#btn-sun-board, #btn-sun-admin")) toggleSun();
  if (e.target.closest("#btn-moon-board, #btn-moon-admin, #btn-moon-post"))
    toggleMoon();
});
initBoard(route);
initPost({ cameFromBoard, lastBoardHash });
initAdmin();
initConfirm();
initTip();
