// === Confirm Dialog ===
// A modal card on a blurred overlay. Cancel, Escape and a click on the backdrop
// all dismiss it; only the confirm button runs the callback.
const $ = (id) => document.getElementById(id);

let confirmCallback = null;
let returnFocus = null;
let previousOverflow = "";
let previousInert = [];

function setBackgroundBlocked(blocked) {
  if (blocked) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    previousInert = ["board-view", "post-view", "admin-view", "music-view", "main-content", "player-queue", "global-search"]
      .map((id) => document.getElementById(id)).filter(Boolean)
      .concat([...document.querySelectorAll(".app-nav, .player-bar")])
      .map((element) => ({ element, inert: element.inert }));
    previousInert.forEach(({ element }) => { element.inert = true; });
  } else {
    document.body.style.overflow = previousOverflow;
    previousInert.forEach(({ element, inert }) => { element.inert = inert; });
    previousInert = [];
  }
}

// opts: { heading, quote, text, confirmLabel }. `quote` (e.g. a post title) is
// shown in italic quotes before `text`. Everything goes in via textContent.
export function showConfirm(opts, onConfirm) {
  const { heading = "Are you sure?", quote = "", text = "", confirmLabel = "delete" } = opts;
  $("confirm-heading").textContent = heading;
  $("confirm-quote").textContent = quote ? `“${quote}”` : "";
  $("confirm-text").textContent = text;
  $("confirm-yes").textContent = confirmLabel;
  confirmCallback = onConfirm;
  returnFocus = document.activeElement;
  setBackgroundBlocked(true);
  $("confirm-overlay").classList.remove("hidden");
  // The safe choice takes focus, so an accidental Enter keeps the post.
  $("btn-confirm-cancel").focus();
}

export function closeConfirm() {
  $("confirm-overlay").classList.add("hidden");
  setBackgroundBlocked(false);
  confirmCallback = null;
  if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
  returnFocus = null;
}

const isOpen = () => !$("confirm-overlay").classList.contains("hidden");

export function initConfirm() {
  $("btn-confirm-cancel").addEventListener("click", closeConfirm);
  $("confirm-yes").addEventListener("click", async () => {
    const cb = confirmCallback;
    closeConfirm();
    if (cb) await cb();
  });
  // Only a click that lands on the overlay itself, not one inside the card.
  $("confirm-overlay").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeConfirm();
  });
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") closeConfirm();
    // Keep Tab cycling between the two buttons while the dialog is modal.
    if (e.key === "Tab") {
      const keep = $("btn-confirm-cancel");
      const yes = $("confirm-yes");
      const next = document.activeElement === keep ? yes : keep;
      e.preventDefault();
      next.focus();
    }
  });
}
