import { beginNavigation, isCurrentNavigation } from "./analytics.js";
import { clearStats } from "./stats.js";
import { state } from "./state.js";
import { getToken } from "./auth.js";
import { CATEGORIES } from "./config.js";
import { parseBoardParams } from "./board-params.js";
import { loadBoard } from "./board.js";
import { loadPost } from "./post.js";
import { showAdminPanel, showAdminLogin } from "./admin.js";
import { tip } from "./tip.js";

// === Router ===
// The board filter state lives in the URL hash; see board-params.js.
// Board → post → back should land where the reader left off: remember the last
// board hash and its scroll offset, and restore both when returning.
let prevKind = null;
let boardReturn = { hash: "#/", scrollY: 0 };

export const cameFromBoard = () => prevKind === "board-to-post";
export const lastBoardHash = () => boardReturn.hash;

export function route() {
  const hash = location.hash || "#/";
  clearStats();
  const key = hash.startsWith("#/post/") ? hash.split("?")[0] : hash.startsWith("#/admin") ? "admin" : "board";
  const kind = key === "board" ? "board" : key === "admin" ? "admin" : "post";
  const wasBoard = prevKind === "board";
  const returning = kind === "board" && prevKind?.endsWith("post") && hash === boardReturn.hash;
  if (wasBoard && kind !== "board") boardReturn.scrollY = window.scrollY;
  prevKind = kind === "post" && wasBoard ? "board-to-post" : kind;
  const navigation = beginNavigation(key);
  const views = ["board-view", "post-view", "admin-view"];
  views.forEach((v) =>
    document.getElementById(v).classList.add("hidden"),
  );

  if (hash.startsWith("#/post/")) {
    document.getElementById("post-view").classList.remove("hidden");
    // Every post opens at the top — including older/newer jumps and direct loads,
    // which would otherwise keep the previous post's scroll offset.
    window.scrollTo(0, 0);
    loadPost(hash.slice(7), navigation);
  } else if (hash.startsWith("#/admin")) {
    document.title = "admin · sanctum";
    document.getElementById("admin-view").classList.remove("hidden");
    if (getToken()) showAdminPanel();
    else showAdminLogin();
  } else {
    document.title = "sanctum";
    document.getElementById("board-view").classList.remove("hidden");
    // Returning from Stripe Checkout: verify the session, then scrub its id from
    // the URL (replaceState, so this doesn't re-enter the router).
    if (hash.startsWith("#/tip/thanks")) {
      const qi = hash.indexOf("?");
      const sid =
        (qi >= 0
          ? new URLSearchParams(hash.slice(qi + 1)).get("s")
          : null) || new URLSearchParams(location.search).get("s");
      history.replaceState(null, "", location.pathname + "#/");
      if (sid) tip.handleReturn(sid);
    }
    const { q, category, tag } = parseBoardParams(hash, CATEGORIES);
    state.category = category;
    state.q = q;
    state.tag = tag;
    const input = document.getElementById("search-input");
    if (input.value !== q) input.value = q; // don't disrupt the caret while typing
    boardReturn.hash = location.hash || "#/";
    const scrollY = returning ? boardReturn.scrollY : null;
    loadBoard(navigation).then(() => {
      if (scrollY != null && isCurrentNavigation(navigation)) window.scrollTo(0, scrollY);
    });
  }
}
