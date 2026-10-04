import "./storage-migration.js";
import "./theme-init.js";
import { drizzle } from "./drizzle.js";
import { hexToRgb } from "./utils.js";
import { isMoonOn, enterMoonMode, exitMoonMode, moonPrevTheme, setMoonButtons } from "./moon.js";

// === Sun ===
// Ambient warm-sky canvas: a pixel sun positioned by the real local clock.
// Colours come from CSS vars (--sun-*) per convention. Toggled independently
// of the theme (see toggleSun); mutually exclusive with drizzle.
export const sun = (function () {
  const canvas = document.getElementById("sun-canvas");
  const ctx = canvas.getContext("2d");
  const hud = document.getElementById("sun-hud");
  const hudDot = hud.querySelector(".dot");
  const hudLabel = hud.querySelector(".label");

  const rgb = (c) => "rgb(" + c.r + "," + c.g + "," + c.b + ")";
  const rgba = (c, a) =>
    "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")";

  let pal = null;
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => hexToRgb(cs.getPropertyValue(n));
    pal = {
      skyTop: v("--sun-sky-top"),
      skyMid: v("--sun-sky-mid"),
      skyBottom: v("--sun-sky-bottom"),
      core: v("--sun-core"),
      mid: v("--sun-mid"),
      warm: v("--sun-warm"),
      edge: v("--sun-edge"),
      ray: v("--sun-ray"),
      glow: v("--sun-glow"),
      tint: v("--sun-tint"),
    };
  }

  // Pre-bake a pixelated sun sprite centered in its own square canvas so it
  // can be re-blitted cheaply each frame as the day passes.
  function buildSunSprite(R) {
    const half = Math.ceil(R * 2.7);
    const S = half * 2;
    const cv = document.createElement("canvas");
    cv.width = S;
    cv.height = S;
    const c = cv.getContext("2d");
    const sx = half,
      sy = half,
      cell = 16;

    const bloom = c.createRadialGradient(
      sx,
      sy,
      R * 0.2,
      sx,
      sy,
      R * 2.6,
    );
    bloom.addColorStop(0, rgba(pal.glow, 0.55));
    bloom.addColorStop(0.45, rgba(pal.glow, 0.2));
    bloom.addColorStop(1, rgba(pal.glow, 0));
    c.fillStyle = bloom;
    c.fillRect(0, 0, S, S);

    for (let y = 0; y < S; y += cell) {
      for (let x = 0; x < S; x += cell) {
        const cx = x + cell / 2,
          cy = y + cell / 2;
        const d = Math.hypot(cx - sx, cy - sy) / R;
        const checker =
          (Math.round(x / cell) + Math.round(y / cell)) % 2 === 0;
        let col = null;
        if (d < 0.46) col = rgb(pal.core);
        else if (d < 0.66) col = rgb(pal.mid);
        else if (d < 0.84) col = rgb(pal.warm);
        else if (d < 1.0) col = rgb(pal.edge);
        else if (d < 1.24) {
          if (checker && Math.random() < 0.9) col = rgb(pal.ray);
        } else if (d < 1.55) {
          if (checker && Math.random() < 0.3) col = rgba(pal.ray, 0.5);
        }
        if (col) {
          c.fillStyle = col;
          c.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
        }
      }
    }

    const rays = 8;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2 + 0.2;
      for (let k = 0; k < 3; k++) {
        const dist = R * (1.32 + k * 0.24);
        const rx = Math.round((sx + Math.cos(a) * dist) / cell) * cell;
        const ry = Math.round((sy + Math.sin(a) * dist) / cell) * cell;
        if (k > 0 && Math.random() < 0.3) continue;
        const ra =
          (k === 0 ? 0.9 : 0.55 - k * 0.15) *
          (0.6 + Math.random() * 0.55);
        c.fillStyle = rgba(pal.ray, Math.min(1, ra).toFixed(2));
        c.fillRect(rx + 0.5, ry + 0.5, cell - 1, cell - 1);
      }
    }
    return cv;
  }

  // Sun position from the real local clock: rises east/low ~06:00, peaks
  // top-centre at midday, sets west/low ~18:00.
  function sunPos(W, H) {
    const now = new Date();
    const hours =
      now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    let p = (hours - 6) / 12;
    p = Math.max(0, Math.min(1, p));
    return {
      x: W * (0.12 + 0.76 * p),
      y: H * (0.66 - 0.48 * Math.sin(p * Math.PI)),
      p,
    };
  }
  function clockLabel() {
    const now = new Date();
    return (
      String(now.getHours()).padStart(2, "0") +
      ":" +
      String(now.getMinutes()).padStart(2, "0")
    );
  }

  let W = 0,
    H = 0,
    dpr = 1,
    t = 0,
    raf = null,
    hudFrame = 0,
    frames = [];
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    readColors();
    const sunR = Math.min(W, H) * 0.23;
    frames = [];
    for (let i = 0; i < 5; i++) frames.push(buildSunSprite(sunR));
  }

  function frame() {
    t += 1;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, rgb(pal.skyTop));
    g.addColorStop(0.55, rgb(pal.skyMid));
    g.addColorStop(1, rgb(pal.skyBottom));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    if (frames.length) {
      const pos = sunPos(W, H);
      const spr = frames[Math.floor(t / 9) % frames.length];
      const hw = spr.width / 2;
      ctx.drawImage(spr, pos.x - hw, pos.y - hw);
    }

    const mg = ctx.createLinearGradient(0, H, 0, H * 0.5);
    mg.addColorStop(0, rgba(pal.skyTop, 0.1));
    mg.addColorStop(1, rgba(pal.skyTop, 0));
    ctx.fillStyle = mg;
    ctx.fillRect(0, H * 0.5, W, H * 0.5);

    if (hudFrame++ % 20 === 0) {
      const col = rgb(pal.tint);
      hudDot.style.background = col;
      hudDot.style.boxShadow = "0 0 6px " + col;
      hudLabel.textContent = "sunshine · " + clockLabel();
    }
    raf = requestAnimationFrame(frame);
  }

  function start() {
    canvas.style.display = "block";
    hud.style.display = "inline-flex";
    resize();
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() {
    canvas.style.display = "none";
    hud.style.display = "none";
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  function isOn() {
    return !!raf;
  }

  window.addEventListener("resize", () => {
    if (raf) resize();
  });
  return { start, stop, isOn };
})();

// Sun mode is an independent toggle: it forces the light theme, hides the
// drizzle rain and the moon sky, and restores the previous theme (moon mode
// included) when switched off.
let sunOn = false;
export const isSunOn = () => sunOn;
function setSunButtons() {
  document
    .querySelectorAll("#btn-sun-board, #btn-sun-admin")
    .forEach((b) => {
      b.classList.toggle("is-active", sunOn);
      b.setAttribute("aria-pressed", String(sunOn));
    });
}
// Leave sun mode without touching the theme (the theme toggle then picks a theme).
export function exitSunMode() {
  sun.stop();
  document.documentElement.removeAttribute("data-sun");
  sunOn = false;
  localStorage.removeItem("sanctum_sun");
  setSunButtons();
}
export function toggleSun() {
  if (!sunOn) {
    const prev =
      document.documentElement.getAttribute("data-theme") || "dark";
    localStorage.setItem("sanctum_sun_prev", prev);
    // Keep moon's own memory: switching sun off hands back to moon mode.
    if (isMoonOn()) exitMoonMode({ keepPrev: true });
    document.documentElement.setAttribute("data-theme", "light");
    document.documentElement.setAttribute("data-sun", "1");
    localStorage.setItem("sanctum_theme", "light");
    drizzle.stop();
    sun.start();
    sunOn = true;
    localStorage.setItem("sanctum_sun", "1");
  } else {
    sun.stop();
    const prev = localStorage.getItem("sanctum_sun_prev") || "dark";
    document.documentElement.removeAttribute("data-sun");
    sunOn = false;
    localStorage.removeItem("sanctum_sun");
    if (prev === "moon") enterMoonMode(moonPrevTheme());
    else {
      document.documentElement.setAttribute("data-theme", prev);
      localStorage.setItem("sanctum_theme", prev);
      drizzle.setTheme(prev);
    }
  }
  setSunButtons();
  setMoonButtons();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    drizzle.stop();
    sun.stop();
    return;
  }
  if (sunOn) sun.start();
  else
    drizzle.setTheme(
      document.documentElement.getAttribute("data-theme") || "dark",
    );
});

// Restore persisted sun mode on load (theme was already forced light above).
if (localStorage.getItem("sanctum_sun")) {
  if (isMoonOn()) exitMoonMode({ keepPrev: true });
  document.documentElement.setAttribute("data-theme", "light");
  document.documentElement.setAttribute("data-sun", "1");
  drizzle.stop();
  sun.start();
  sunOn = true;
  setSunButtons();
  setMoonButtons();
}
