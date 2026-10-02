// === Confirm Dialog ===
let confirmCallback = null;

export function showConfirm(msg, onConfirm) {
  document.getElementById("confirm-msg").textContent = msg;
  confirmCallback = onConfirm;
  document.getElementById("confirm-yes").onclick = async () => {
    const cb = confirmCallback;
    closeConfirm();
    if (cb) await cb();
  };
  document.getElementById("confirm-overlay").classList.remove("hidden");
}

export function closeConfirm() {
  document.getElementById("confirm-overlay").classList.add("hidden");
  confirmCallback = null;
}

export function initConfirm() {
  document
    .getElementById("btn-confirm-cancel")
    .addEventListener("click", closeConfirm);
}
