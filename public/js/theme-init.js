import "./storage-migration.js";

// === Theme ===
// Applies the saved theme (light / dark / moon). Imported (for side effects) by
// every module that reads data-theme at load, so it always runs before
// drizzle/sun/moon initialise.
(function initTheme() {
  const saved = localStorage.getItem("sanctum_theme");
  if (saved === "light" || saved === "dark" || saved === "moon")
    document.documentElement.setAttribute("data-theme", saved);
})();
