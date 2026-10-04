// Runs before styles load. The module controller validates and migrates storage.
// This classic script runs before storage-migration.js (a module), so a visitor
// who has only the legacy exxk_* keys still gets their theme on first paint.
// The exxk_* fallbacks are intentional; the migration rewrites them right after.
(() => {
  let selected = "dark", sun = false;
  try {
    selected = localStorage.getItem("sanctum_theme") || localStorage.getItem("exxk_theme") || "dark";
    sun = (localStorage.getItem("sanctum_sun") || localStorage.getItem("exxk_sun")) === "1";
  } catch { /* private storage */ }
  if (!["light", "dark", "moon"].includes(selected)) selected = "dark";
  const root = document.documentElement;
  root.dataset.theme = sun ? "light" : selected;
  root.dataset.ambient = sun ? "sun" : selected === "dark" ? "drizzle" : selected === "moon" ? "moon" : "none";
  if (sun) root.dataset.sun = "1";
})();
