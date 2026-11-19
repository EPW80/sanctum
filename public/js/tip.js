import { api } from "./api.js";
import { TIPS_ENABLED } from "./config.js";

// === Tip Jar ===
// A three-stage dialog for one-time reader tips. The charge happens on Stripe's
// hosted page, so stage 2 hands off and stage 3 renders on the way back — only
// after the server confirms the session was actually paid. By design this never
// nags: it opens from the pill alone, no amount is ever preselected, and ✕ / Esc /
// backdrop / "Maybe another day" all close it immediately with no second ask.
export function isTipOpen() {
  return !document
    .getElementById("tip-overlay")
    .classList.contains("hidden");
}

export const tip = (function () {
  const overlay = document.getElementById("tip-overlay");
  const sheet = document.getElementById("tip-sheet");
  const stages = {
    choose: document.getElementById("tip-stage-choose"),
    confirm: document.getElementById("tip-stage-confirm"),
    thanks: document.getElementById("tip-stage-thanks"),
  };
  const amountsEl = document.getElementById("tip-amounts");
  const tiers = Array.from(amountsEl.querySelectorAll("[data-amount]"));
  const continueBtn = document.getElementById("btn-tip-continue");
  const sendBtn = document.getElementById("btn-tip-send");
  const errEl = document.getElementById("tip-error");
  let stage = "choose";
  let amount = null; // starts null, always — nothing is preselected
  let busy = false;
  let lastFocus = null;
  let background = [], previousOverflow = "";
  function blockBackground(blocked) {
    if (blocked) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      background = [...document.querySelectorAll("main, .app-nav, .player-bar, #player-queue")].map((el) => ({ el, inert: el.inert }));
      background.forEach(({el}) => { el.inert = true; });
    } else {
      document.body.style.overflow = previousOverflow;
      background.forEach(({el,inert}) => { el.inert = inert; });
      background = [];
    }
  }

  function render() {
    sheet.classList.toggle("is-thanks", stage === "thanks");
    sheet.querySelector(".tip-chip").textContent = `tip jar · ${{choose: 1, confirm: 2, thanks: 3}[stage]}/3`;
    Object.keys(stages).forEach((k) =>
      stages[k].classList.toggle("hidden", k !== stage),
    );
    tiers.forEach((b) => {
      const on = Number(b.dataset.amount) === amount;
      b.classList.toggle("is-selected", on);
      b.setAttribute("aria-checked", String(on));
      // Roving tabindex: the radiogroup is one tab stop, arrows move within it.
      b.tabIndex = on || (amount == null && b === tiers[0]) ? 0 : -1;
    });
    continueBtn.disabled = amount == null;
    continueBtn.textContent =
      amount == null ? "choose an amount" : `tip $${amount} →`;
    document.getElementById("tip-sum-amount").textContent =
      amount == null ? "" : "$" + amount;
    sendBtn.disabled = busy;
    sendBtn.textContent = busy ? "redirecting…" : "continue to checkout ↗";
  }

  function open(atStage, paidAmount) {
    stage = atStage || "choose";
    amount = paidAmount != null ? paidAmount : null;
    busy = false;
    errEl.classList.add("hidden");
    if (stage === "thanks") {
      document.getElementById("tip-thanks-line").textContent =
        amount == null
          ? "that goes straight to sanctum."
          : `your $${amount} goes to sanctum directly — only the card processor takes its cut.`;
    }
    if (overlay.classList.contains("hidden")) { lastFocus = document.activeElement; blockBackground(true); }
    overlay.classList.remove("hidden");
    render();
    sheet.focus();
  }

  function close() {
    overlay.classList.add("hidden");
    blockBackground(false);
    stage = "choose";
    amount = null;
    busy = false;
    errEl.classList.add("hidden");
    render();
    // Back to whatever opened this, or the pill itself — a programmatic open (the
    // Stripe return) leaves activeElement on <body>, which is nowhere to land.
    const back =
      lastFocus && lastFocus.isConnected && lastFocus.offsetParent
        ? lastFocus
        : document.getElementById("btn-tip");
    if (back && back.focus) back.focus();
    lastFocus = null;
  }

  function select(a) {
    amount = a;
    render();
  }
  function goConfirm() {
    if (amount != null) {
      stage = "confirm";
      render();
      sendBtn.focus();
    }
  }
  function goChoose() {
    stage = "choose";
    render();
    continueBtn.focus();
  } // amount retained

  async function submit() {
    if (busy || amount == null) return;
    busy = true;
    errEl.classList.add("hidden");
    render();
    try {
      const data = await api("POST", "/tip", { amount });
      // Only ever hand the reader off to Stripe. Parsed rather than prefix-matched
      // so a lookalike host (checkout.stripe.com.example) can't pass.
      const dest = new URL(data.url, location.origin);
      if (
        dest.protocol !== "https:" ||
        !/(^|\.)stripe\.com$/.test(dest.hostname)
      ) {
        throw new Error("unexpected checkout destination");
      }
      location.assign(dest.href);
    } catch (err) {
      busy = false;
      errEl.textContent =
        err.message || "couldn't reach checkout — try again";
      errEl.classList.remove("hidden");
      render();
    }
  }

  async function handleReturn(sessionId) {
    let ok = false;
    try {
      const data = await api(
        "GET",
        "/tip/" + encodeURIComponent(sessionId),
      );
      if (data.paid) {
        open("thanks", data.amount);
        ok = true;
      }
    } catch (err) {
      console.error("tip verify:", err);
    }
    if (!ok) {
      open("choose");
      errEl.textContent =
        "We couldn’t confirm that payment. If you were charged, please get in touch.";
      errEl.classList.remove("hidden");
    }
  }

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener("keydown", (e) => {
    if (!isTipOpen()) return;
    if (e.key === "Escape") {
      close();
      return;
    }
    if (e.key === "Tab") {
      const f = Array.from(sheet.querySelectorAll("button")).filter(
        (el) =>
          !el.disabled && el.tabIndex >= 0 && el.offsetParent !== null,
      );
      if (!f.length) return;
      const first = f[0],
        last = f[f.length - 1];
      if (!f.includes(document.activeElement)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (
      (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
      amountsEl.contains(document.activeElement)
    ) {
      e.preventDefault();
      const i = tiers.findIndex(
        (b) => Number(b.dataset.amount) === amount,
      );
      const step = e.key === "ArrowRight" ? 1 : -1;
      const n =
        i < 0
          ? step > 0
            ? 0
            : tiers.length - 1
          : (i + step + tiers.length) % tiers.length;
      select(Number(tiers[n].dataset.amount));
      tiers[n].focus();
    }
  });

  return {
    open,
    close,
    select,
    goConfirm,
    goChoose,
    submit,
    handleReturn,
  };
})();

export function initTip() {
  if (TIPS_ENABLED === true)
    document.getElementById("btn-tip").classList.remove("hidden");
  document
    .getElementById("btn-tip")
    .addEventListener("click", () => tip.open());
  document
    .getElementById("btn-tip-continue")
    .addEventListener("click", tip.goConfirm);
  document
    .getElementById("btn-tip-change")
    .addEventListener("click", tip.goChoose);
  document
    .getElementById("btn-tip-send")
    .addEventListener("click", tip.submit);
  document.getElementById("tip-amounts").addEventListener("click", (e) => {
    const b = e.target.closest("[data-amount]");
    if (b) tip.select(Number(b.dataset.amount));
  });
  document
    .querySelectorAll("#btn-tip-close, #btn-tip-dismiss, #btn-tip-done")
    .forEach((b) => {
      b.addEventListener("click", tip.close);
    });
}
