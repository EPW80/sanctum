import "./storage-migration.js";
import { restoreAppearance, changeAppearance } from "./appearance-state.js";
import { drizzle } from "./drizzle.js";
import { sun } from "./sun.js";
import { moonSky } from "./moon.js";
import { startMoon3D, stopMoon3D } from "./moon-gl.js";

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => {
  try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); }
  catch { /* private storage */ }
};
let current = restoreAppearance({
  theme: read("sanctum_theme"), sun: read("sanctum_sun"),
  sunPrev: read("sanctum_sun_prev"), moonPrev: read("sanctum_moon_prev"),
});
let drizzleSettings = null;
try { drizzleSettings = JSON.parse(read("sanctum_drizzle") || "null"); }
catch { /* malformed historical preference */ }
drizzle.configure(drizzleSettings, (settings) => write("sanctum_drizzle", JSON.stringify(settings)));
let generation = 0;
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

function updateButtons() {
  document.querySelectorAll("[id^='btn-moon-']").forEach((button) => {
    const on = current.ambient === "moon";
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", String(on));
  });
  document.querySelectorAll("[id^='btn-sun-']").forEach((button) => {
    const on = current.ambient === "sun";
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", String(on));
  });
  document.querySelectorAll("[id^='btn-theme-']").forEach((button) => {
    button.setAttribute("aria-label", `Switch to ${current.theme === "dark" ? "light" : "dark"} theme`);
  });
}

async function syncRenderer() {
  const turn = ++generation;
  drizzle.stop(); sun.stop(); moonSky.stop(); stopMoon3D();
  if (document.hidden) return;
  if (current.ambient === "drizzle") drizzle.start();
  if (current.ambient === "sun") sun.start();
  if (current.ambient !== "moon") return;
  if (motion.matches) { moonSky.start(); return; }
  try {
    await startMoon3D();
    if (turn !== generation || document.hidden || current.ambient !== "moon") stopMoon3D();
  } catch (error) {
    if (turn === generation && !document.hidden && current.ambient === "moon") moonSky.start();
    console.warn("Moon WebGL unavailable; using canvas fallback", error);
  }
}

function apply({ persist = true } = {}) {
  const root = document.documentElement;
  root.dataset.theme = current.theme;
  root.dataset.ambient = current.ambient;
  if (current.ambient === "sun") root.dataset.sun = "1";
  else root.removeAttribute("data-sun");
  if (persist) {
    write("sanctum_theme", current.theme);
    write("sanctum_sun", current.ambient === "sun" ? "1" : null);
    write("sanctum_sun_prev", current.sunPrev);
    write("sanctum_moon_prev", current.moonPrev);
  }
  updateButtons();
  syncRenderer();
}

export function toggleTheme() { current = changeAppearance(current, "theme"); apply(); }
export function toggleMoon() { current = changeAppearance(current, "moon"); apply(); }
export function toggleSun() { current = changeAppearance(current, "sun"); apply(); }
export function getAppearance() { return { ...current }; }

document.addEventListener("visibilitychange", () => syncRenderer());
document.addEventListener("sanctum:moon-gl-failed", () => {
  if (current.ambient === "moon" && !document.hidden) moonSky.start();
});
motion.addEventListener?.("change", () => syncRenderer());
apply();
