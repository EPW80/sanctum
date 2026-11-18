// === Storage namespace migration (exxk_* → sanctum_*) ===
// One-time and idempotent; runs before any key is read. Do not remove as part
// of unrelated work — it preserves reaction flags and live admin sessions.
// Historical appearance keys may migrate too, but no longer affect the interface.
(function migrateStorageKeys() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (const key of Object.keys(store)) {
        if (!key.startsWith("exxk_")) continue;
        const next = "sanctum_" + key.slice(5);
        if (store.getItem(next) === null)
          store.setItem(next, store.getItem(key));
        store.removeItem(key);
      }
    } catch (e) {
      /* storage unavailable */
    }
  }
})();

// Side-effect module: main.js must import this FIRST so the migration runs before
// any other module reads storage.
export {};
