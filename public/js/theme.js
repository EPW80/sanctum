import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { isSunOn, exitSunMode } from "./sun.js";
import { isMoonOn, exitMoonMode, moonPrevTheme, setMoonButtons } from "./moon.js";

// The theme toggle cycles light ↔ dark. Moon mode has its own toggle (moon.js);
// while it is on, the cycle continues from the theme moon would restore and
// moon mode ends here.
export function toggleTheme() {
  if (isSunOn()) exitSunMode();
  const cur = document.documentElement.getAttribute("data-theme");
  let base = cur;
  if (isMoonOn()) {
    base = moonPrevTheme();
    exitMoonMode();
  }
  const next = base === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("sanctum_theme", next);
  drizzle.setTheme(next);
  setMoonButtons();
}
