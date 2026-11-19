import { beginNavigation } from "./analytics.js";
import { clearStats } from "./stats.js";
import { state } from "./state.js";
import { getToken } from "./auth.js";
import { CATEGORIES } from "./config.js";
import { parseBoardParams, parseCatalogParams, postIdFromHash } from "./board-params.js";
import { loadBoard, showCachedBoard } from "./board.js";
import { loadMusic } from "./music.js";
import { collectionFromHash } from "./music-data.js";
import { loadPost } from "./post.js";
import { showAdminPanel, showAdminLogin } from "./admin.js";
import { isComposeDirty, leaveCompose, hideCompose } from "./compose.js";
import { tip } from "./tip.js";

// === Router ===
// The board filter state lives in the URL hash; see board-params.js.
// Board → post → back should land where the reader left off: remember the last
// board hash and its scroll offset, and restore both when returning.
// Each history entry is stamped once, when first created, with the hash it was
// opened from. Back/Forward revisit entries without restamping them, so the stamp
// says what history.back() really reaches from here.
let prevKind = null;
let currentHash = null;
let boardReturn = { hash: "#/", scrollY: 0 };

const isBoardHash = (h) => !h.startsWith("#/post/") && !h.startsWith("#/admin");
export const cameFromBoard = () => {
  const from = history.state?.from;
  return typeof from === "string" && isBoardHash(from);
};
export const lastBoardHash = () => boardReturn.hash;

export function route() {
  let hash = location.hash || "#/";
  if (hash.startsWith("#/tip/thanks")) {
    const query = new URLSearchParams(hash.split("?")[1] || "");
    const sid = query.get("s") || new URLSearchParams(location.search).get("s");
    history.replaceState(null, "", location.pathname + "#/");
    hash = "#/";
    if (sid) void tip.handleReturn(sid);
  }
  const collection = collectionFromHash(hash);
  // Hash navigation (browser Back/Forward, links) out of admin with unsaved
  // compose edits: re-push the admin URL (so the entry we landed on is left
  // intact and the next Back asks again) and ask first. Discarding re-applies the
  // navigation; keeping leaves the editor exactly as it was.
  if (currentHash?.startsWith("#/admin") && currentHash !== hash && isComposeDirty()) {
    history.pushState({ from: hash }, "", currentHash);
    leaveCompose(() => {
      hideCompose();
      location.hash = hash;
    });
    return;
  }
  if (!history.state || !("from" in history.state))
    history.replaceState({ ...history.state, from: currentHash }, "");
  currentHash = hash;
  clearStats();
  const postId = hash.startsWith("#/post/") ? postIdFromHash(hash) : null;
  const key = postId !== null ? `#/post/${postId}` : hash.startsWith("#/admin") ? "admin" : collection;
  const kind = ["discover", "tracks", "archive"].includes(key) ? "board" : key === "admin" ? "admin" : "post";
  const wasBoard = prevKind === "board";
  const returning = kind === "board" && prevKind === "post" && hash === boardReturn.hash;
  if (wasBoard && kind !== "board") boardReturn.scrollY = window.scrollY;
  prevKind = kind;
  const navigation = beginNavigation(key);
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (kind === "board" && link.dataset.nav === collection) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.body.classList.toggle("admin-route", kind === "admin");
  document.querySelector(".app-nav").classList.toggle("hidden", kind === "admin");
  const views = ["board-view", "post-view", "admin-view", "music-view"];
  views.forEach((v) =>
    document.getElementById(v).classList.add("hidden"),
  );

  if (hash.startsWith("#/post/")) {
    document.getElementById("post-view").classList.remove("hidden");
    // Every post opens at the top — including older/newer jumps and direct loads,
    // which would otherwise keep the previous post's scroll offset.
    window.scrollTo(0, 0);
    document.querySelector(".post-back-word").textContent = collectionFromHash(boardReturn.hash);
    loadPost(postId, navigation);
  } else if (hash.startsWith("#/admin")) {
    document.title = "admin · sanctum";
    document.getElementById("admin-view").classList.remove("hidden");
    if (getToken()) showAdminPanel();
    else showAdminLogin();
  } else {
    document.title = "sanctum";
    document.getElementById(collection === "archive" ? "board-view" : "music-view").classList.remove("hidden");
    const { q, category, tag } = parseBoardParams(hash, CATEGORIES);
    const { year, sort } = parseCatalogParams(hash);
    document.getElementById("global-search-input").value = collection === "archive" ? "" : q;
    if (collection !== "archive") {
      boardReturn.hash = hash;
      const result = loadMusic(collection, q, navigation, returning, { category, tag, year, sort });
      if (returning) window.scrollTo(0, boardReturn.scrollY);
      else if (!wasBoard) window.scrollTo(0, 0);
      return result;
    }
    state.category = category;
    state.year = year;
    state.q = q;
    state.tag = tag;
    const input = document.getElementById("search-input");
    if (input.value !== q) input.value = q; // don't disrupt the caret while typing
    boardReturn.hash = location.hash || "#/";
    if (returning && showCachedBoard(navigation)) {
      window.scrollTo(0, boardReturn.scrollY);
      return;
    }
    loadBoard(navigation);
  }
}
