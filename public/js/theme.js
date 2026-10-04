import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { isSunOn, exitSunMode } from "./sun.js";
import {
  isMoonOn,
  enterMoonMode,
  exitMoonMode,
  moonPrevTheme,
  setMoonButtons,
} from "./moon.js";

// Moon, sun and drizzle are mutually exclusive. This module sits above sun.js
// and moon.js, so it coordinates the toggles between them.

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("sanctum_theme", theme);
  drizzle.setTheme(theme);
  setMoonButtons();
}

// The theme toggle cycles light ↔ dark. While moon mode is on, the cycle
// continues from the theme moon would restore and moon mode ends here.
export function toggleTheme() {
  if (isSunOn()) exitSunMode();
  let base = document.documentElement.getAttribute("data-theme");
  if (isMoonOn()) {
    base = moonPrevTheme();
    exitMoonMode();
  }
  applyTheme(base === "dark" ? "light" : "dark");
}

// ◐ turns moon mode on, or off again back to the theme it replaced.
export function toggleMoon() {
  if (isMoonOn()) {
    const prev = moonPrevTheme();
    exitMoonMode();
    applyTheme(prev);
    return;
  }
  let prev = document.documentElement.getAttribute("data-theme") || "dark";
  if (isSunOn()) {
    // Sun mode forces light; remember the theme sun would have restored
    // (unless that was moon itself, in which case keep moon's own memory).
    const sunPrev = localStorage.getItem("sanctum_sun_prev");
    prev = sunPrev === "moon" ? moonPrevTheme() : sunPrev || "dark";
    exitSunMode();
  }
  enterMoonMode(prev);
}
