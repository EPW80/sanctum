import "./storage-migration.js";

// === Theme ===
// Applies the saved theme. Imported (for side effects) by every module that reads
// data-theme at load, so it always runs before drizzle/sun initialise.
(function initTheme() {
  const saved = localStorage.getItem("sanctum_theme");
  if (saved) document.documentElement.setAttribute("data-theme", saved);
})();
