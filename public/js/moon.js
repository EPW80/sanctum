import "./storage-migration.js";
import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { hexToRgb } from "./utils.js";
import { moonInfo, moonLabel, moonPosition } from "./moon-phase.js";

// === Moon ===
// Night-sky canvas for moon mode: a pixel moon showing tonight's real phase,
// placed by the local clock, with a glow, twinkling stars, the odd shooting star
// and a little pointer parallax. Colours come from CSS vars (--moon-*). Runs only
// while moon mode is on and the tab is visible; mutually exclusive with drizzle
// and sun (theme.js / sun.js call exitMoonMode()).
export const moonSky = (function () {
  const canvas = document.getElementById("moon-canvas");
  const ctx = canvas.getContext("2d");
  const hud = document.getElementById("moon-hud");
  const hudLabel = hud.querySelector(".label");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const rgb = (c) => `rgb(${c.r},${c.g},${c.b})`;
  const rgba = (c, a) => `rgba(${c.r},${c.g},${c.b},${a})`;

  let pal = null;
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => hexToRgb(cs.getPropertyValue(n));
    pal = {
      skyTop: v("--moon-sky-top"),
      skyMid: v("--moon-sky-mid"),
      skyBottom: v("--moon-sky-bottom"),
      glow: v("--moon-glow"),
      star: v("--moon-star"),
      lit: v("--moon-lit"),
      litRim: v("--moon-lit-rim"),
      litCrater: v("--moon-lit-crater"),
      dark: v("--moon-dark"),
      darkCrater: v("--moon-dark-crater"),
    };
  }

  // Pixel-grid moon disc (same blocky language as the sun sprite). Cells right
  // of the terminator are lit while waxing, left of it while waning; the
  // terminator is the ellipse x = ±k·√(1−y²) with k = cos(2π·phase).
  const CRATERS = [[-0.35, -0.25, 0.22], [0.25, 0.3, 0.18], [0.1, -0.45, 0.12], [-0.15, 0.42, 0.14], [0.42, -0.1, 0.1]];
  function buildSprite(R, phase) {
    const cell = Math.max(6, Math.round(R / 7));
    const half = Math.ceil(R) + cell;
    const cv = document.createElement("canvas");
    cv.width = cv.height = half * 2;
    const c = cv.getContext("2d");
    const k = Math.cos(2 * Math.PI * phase);
    const waxing = phase < 0.5;
    for (let y = -R; y < R; y += cell)
      for (let x = -R; x < R; x += cell) {
        const nx = (x + cell / 2) / R, ny = (y + cell / 2) / R;
        const r2 = nx * nx + ny * ny;
        if (r2 > 1) continue;
        const w = Math.sqrt(1 - ny * ny);
        const lit = waxing ? nx > w * k : nx < -w * k;
        const crater = CRATERS.some(([cx, cy, cr]) => (nx - cx) ** 2 + (ny - cy) ** 2 < cr * cr);
        c.fillStyle = rgb(lit ? (crater ? pal.litCrater : r2 > 0.78 ? pal.litRim : pal.lit) : crater ? pal.darkCrater : pal.dark);
        c.fillRect(half + x + 0.5, half + y + 0.5, cell - 1, cell - 1);
      }
    return { cv, half };
  }

  let W = 0, H = 0, dpr = 1, raf = null, t0 = 0, lastHud = -Infinity;
  let sprite = null, spriteKey = "", info = moonInfo(new Date());
  let stars = [], shoot = null;
  // Pointer in -1..1 and the eased parallax offset that follows it.
  const ptr = { x: 0, y: 0 }, cam = { x: 0, y: 0 };
  const onMove = (e) => {
    ptr.x = (e.clientX / W) * 2 - 1;
    ptr.y = (e.clientY / H) * 2 - 1;
  };

  // Stars get a depth (0.2 near-still … 1 nearest) that scales their parallax.
  // They are scattered a margin beyond the edges so parallax never shows a gap.
  const PAD = 24;
  function makeStars() {
    const n = Math.round((W * H) / 5200);
    stars = Array.from({ length: n }, () => ({
      x: -PAD + Math.random() * (W + PAD * 2),
      y: -PAD + Math.random() * (H * 0.85 + PAD),
      s: Math.random() < 0.12 ? 2 : 1,
      a: 0.25 + Math.random() * 0.65,
      sp: 0.4 + Math.random() * 1.2, // twinkle speed, rad/s
      ph: Math.random() * Math.PI * 2,
      z: 0.2 + Math.random() * 0.8,
    }));
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    readColors();
    makeStars();
    spriteKey = "";
  }

  // Phase and position move slowly: refresh them (and the HUD) once a second.
  function tick(now) {
    info = moonInfo(new Date());
    const R = Math.round(moonPosition(new Date(), W, H).R);
    const key = `${R}:${info.phase.toFixed(3)}`;
    if (key !== spriteKey) {
      spriteKey = key;
      sprite = buildSprite(R, info.phase);
    }
    hudLabel.textContent = moonLabel(info);
    lastHud = now;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const still = reduceMotion.matches;
    // With reduced motion the sky is a still picture, redrawn once a second.
    if (still && now - lastHud < 1000) return;
    if (now - lastHud >= 1000) tick(now);
    const t = (now - t0) / 1000;

    if (!still) {
      cam.x += (ptr.x - cam.x) * 0.03;
      cam.y += (ptr.y - cam.y) * 0.03;
    }

    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, rgb(pal.skyTop));
    g.addColorStop(0.6, rgb(pal.skyMid));
    g.addColorStop(1, rgb(pal.skyBottom));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    for (const s of stars) {
      const a = still ? s.a : s.a * (0.55 + 0.45 * Math.sin(t * s.sp + s.ph));
      ctx.fillStyle = rgba(pal.star, a.toFixed(3));
      ctx.fillRect(Math.round(s.x - cam.x * 14 * s.z), Math.round(s.y - cam.y * 8 * s.z), s.s, s.s);
    }

    if (!still && !shoot && Math.random() < 0.0025)
      shoot = { x: Math.random() * W * 0.8, y: Math.random() * H * 0.3, life: 1 };
    if (shoot) {
      const s = shoot;
      s.x += 7;
      s.y += 2.6;
      s.life -= 1 / 45;
      const sg = ctx.createLinearGradient(s.x - 70, s.y - 26, s.x, s.y);
      sg.addColorStop(0, rgba(pal.star, 0));
      sg.addColorStop(1, rgba(pal.star, Math.max(0, s.life * 0.85).toFixed(3)));
      ctx.strokeStyle = sg;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(s.x - 70, s.y - 26);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
      if (s.life <= 0) shoot = null;
    }

    // The moon is the nearest thing in the sky, so it drifts the most.
    const pos = moonPosition(new Date(), W, H);
    const mx = pos.x - cam.x * 20;
    const my = pos.y - cam.y * 12 + (still ? 0 : Math.sin(t * 0.25) * 2);
    const gr = pos.R * (2 + info.lit); // glow radius: R·(4+2·lit) across
    const glow = ctx.createRadialGradient(mx, my, 0, mx, my, gr);
    const ga = 0.25 + 0.75 * info.lit;
    glow.addColorStop(0, rgba(pal.glow, (0.55 * ga).toFixed(3)));
    glow.addColorStop(0.35, rgba(pal.glow, (0.12 * ga).toFixed(3)));
    glow.addColorStop(1, rgba(pal.glow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(mx - gr, my - gr, gr * 2, gr * 2);
    if (sprite) ctx.drawImage(sprite.cv, Math.round(mx - sprite.half), Math.round(my - sprite.half));

    // A faint warm haze over the bottom 40%.
    const fog = ctx.createLinearGradient(0, H, 0, H * 0.6);
    fog.addColorStop(0, rgba(pal.glow, 0.05));
    fog.addColorStop(1, rgba(pal.glow, 0));
    ctx.fillStyle = fog;
    ctx.fillRect(0, H * 0.6, W, H * 0.4);
  }

  function start() {
    canvas.style.display = "block";
    hud.style.display = "inline-flex";
    if (raf) return;
    resize();
    t0 = performance.now();
    lastHud = -Infinity;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("resize", resize);
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    canvas.style.display = "none";
    hud.style.display = "none";
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("resize", resize);
    shoot = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  return { start, stop, isOn: () => !!raf };
})();

// Moon mode is a separate toggle, like sun mode, but it is a theme in its own
// right: it is on exactly while data-theme is "moon", and sanctum_moon_prev
// remembers the theme to go back to when it is switched off. The toggle itself
// lives in theme.js, which coordinates it with sun mode.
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

// Run the sky exactly while moon mode is on and the tab is visible.
function syncSky() {
  isMoonOn() && !document.hidden ? moonSky.start() : moonSky.stop();
}

export function enterMoonMode(prev) {
  localStorage.setItem("sanctum_moon_prev", prev);
  document.documentElement.setAttribute("data-theme", "moon");
  localStorage.setItem("sanctum_theme", "moon");
  drizzle.setTheme("moon");
  syncSky();
  setMoonButtons();
}

// Leave moon mode without restoring the previous theme: the caller (the theme
// toggle, sun mode) sets the next theme itself, then calls setMoonButtons().
// keepPrev holds on to sanctum_moon_prev for sun mode, which can hand back to
// moon later.
export function exitMoonMode({ keepPrev = false } = {}) {
  moonSky.stop();
  if (!keepPrev) localStorage.removeItem("sanctum_moon_prev");
}

document.addEventListener("visibilitychange", syncSky);

// Moon mode persists as sanctum_theme === "moon"; theme-init already applied it.
syncSky();
setMoonButtons();
