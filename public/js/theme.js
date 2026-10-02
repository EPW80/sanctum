import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { isSunOn, exitSunMode } from "./sun.js";

export function toggleTheme() {
  if (isSunOn()) exitSunMode();
  const next =
    document.documentElement.getAttribute("data-theme") === "dark"
      ? "light"
      : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("sanctum_theme", next);
  drizzle.setTheme(next);
}
