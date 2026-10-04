import "./storage-migration.js";
import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { isSunOn, exitSunMode } from "./sun.js";

// === Moon ===
// Moon mode is a separate toggle, like sun mode, but it is a theme in its own
// right: it is on exactly while data-theme is "moon", and sanctum_moon_prev
// remembers the theme to go back to when it is switched off. The night-sky
// canvas lands with the moon scene; for now the toggle swaps the palette.
export const isMoonOn = () =>
  document.documentElement.getAttribute("data-theme") === "moon";

// The theme moon mode returns to when switched off.
export function moonPrevTheme() {
  return localStorage.getItem("sanctum_moon_prev") || "dark";
}

export function setMoonButtons() {
  document
    .querySelectorAll("#btn-moon-board, #btn-moon-admin, #btn-moon-post")
    .forEach((b) => {
      b.classList.toggle("is-active", isMoonOn());
      b.setAttribute("aria-pressed", String(isMoonOn()));
    });
}

// Leave moon mode without restoring the previous theme (the theme toggle then
// picks a theme itself).
export function exitMoonMode() {
  localStorage.removeItem("sanctum_moon_prev");
}

export function toggleMoon() {
  if (!isMoonOn()) {
    let prev = document.documentElement.getAttribute("data-theme") || "dark";
    if (isSunOn()) {
      // Sun mode forces light; remember the theme sun would have restored
      // (unless that was moon itself, in which case keep moon's own memory).
      const sunPrev = localStorage.getItem("sanctum_sun_prev");
      prev = sunPrev === "moon" ? moonPrevTheme() : sunPrev || "dark";
      exitSunMode();
    }
    localStorage.setItem("sanctum_moon_prev", prev);
    document.documentElement.setAttribute("data-theme", "moon");
    localStorage.setItem("sanctum_theme", "moon");
    drizzle.setTheme("moon");
  } else {
    const prev = moonPrevTheme();
    exitMoonMode();
    document.documentElement.setAttribute("data-theme", prev);
    localStorage.setItem("sanctum_theme", prev);
    drizzle.setTheme(prev);
  }
  setMoonButtons();
}

// Moon mode persists as sanctum_theme === "moon"; only the buttons need
// bringing in line at load.
setMoonButtons();