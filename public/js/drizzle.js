import "./storage-migration.js";
import "./theme-init.js";
import { isTipOpen } from "./tip.js";

// === Drizzle ===
// Ambient rain canvas. Mood/density/tint/splash/mist are driven by `settings`
// (overridable via localStorage "sanctum_drizzle" or the public set() API);
// colors come from CSS vars (--drizzle-tint / --drizzle-bg) per convention.
export const drizzle = (function () {
  const canvas = document.getElementById("drizzle-canvas");
  const ctx = canvas.getContext("2d");
  const ui = document.getElementById("drizzle-ui");
  const panel = document.getElementById("drizzle-panel");
  const hud = document.getElementById("drizzle-hud");
  const hudDot = hud.querySelector(".dot");
  const hudLabel = hud.querySelector(".label");

  let settings = {
    mood: "drizzle",
    density: 1,
    tint: "#9fb4c7",
    splash: true,
    mist: true,
  };
  try {
    const saved = JSON.parse(
      localStorage.getItem("sanctum_drizzle") || "null",
    );
    if (saved && typeof saved === "object")
      Object.assign(settings, saved);
  } catch (e) {
    /* ignore malformed override */
  }

  function hexToRgb(h) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(
      (h || "").trim(),
    );
    return m
      ? {
          r: parseInt(m[1], 16),
          g: parseInt(m[2], 16),
          b: parseInt(m[3], 16),
        }
      : { r: 159, g: 180, b: 199 };
  }

  // Per-mood profile. speed/len are [min,max] ranges in CSS px.
  function moodCfg(mood) {
    switch (mood) {
      case "rain":
        return {
          count: 340,
          speed: [4, 7],
          len: [14, 28],
          wind: 0.14,
          trail: 0.2,
          w: 1.1,
          gust: 0.04,
          lightning: 0,
        };
      case "downpour":
        return {
          count: 620,
          speed: [7, 12],
          len: [20, 42],
          wind: 0.2,
          trail: 0.3,
          w: 1.3,
          gust: 0.07,
          lightning: 0,
        };
      case "storm":
        return {
          count: 900,
          speed: [9, 16],
          len: [26, 58],
          wind: 0.4,
          trail: 0.36,
          w: 1.5,
          gust: 0.34,
          lightning: 1,
        };
      case "drizzle":
      default:
        return {
          count: 190,
          speed: [1.6, 3.4],
          len: [8, 18],
          wind: 0.07,
          trail: 0.13,
          w: 1.0,
          gust: 0.02,
          lightning: 0,
        };
    }
  }

  let tintRgb = { r: 159, g: 180, b: 199 };
  let bgRgb = { r: 17, g: 17, b: 17 };
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    tintRgb = hexToRgb(cs.getPropertyValue("--drizzle-tint"));
    let bg = cs.getPropertyValue("--drizzle-bg").trim();
    if (!/^#?[0-9a-f]{6}$/i.test(bg))
      bg = cs.getPropertyValue("--bg").trim();
    bgRgb = hexToRgb(bg);
  }

  let W = 0,
    H = 0,
    dpr = 1;
  let drops = [];
  let ripples = [];
  let flash = 0;
  let gust = 0;
  let t = 0;
  let raf = null;
  let hudFrame = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);

  function makeDrop(fromTop) {
    const layer = Math.pow(Math.random(), 1.4); // 0 far … 1 near, biased far
    return {
      x: Math.random() * W,
      y: fromTop ? -rnd(0, H * 0.4) : Math.random() * H,
      layer,
      seed: Math.random(),
    };
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    readColors();
  }

  function frame() {
    const mood = settings.mood || "drizzle";
    const density =
      typeof settings.density === "number" ? settings.density : 1;
    const splashOn = settings.splash !== false;
    const mistOn = settings.mist !== false;
    const cfg = moodCfg(mood);
    const target = Math.round(cfg.count * density);

    t += 1;

    // grow / shrink the field toward the target count
    if (drops.length < target) {
      const add = Math.min(24, target - drops.length);
      for (let i = 0; i < add; i++) drops.push(makeDrop(true));
    } else if (drops.length > target) {
      drops.length = target;
    }

    // wind: steady base + slow oscillation + decaying click/storm gust
    gust *= 0.94;
    const stormSway = cfg.gust * Math.sin(t * 0.012) * 6;
    const wind = cfg.wind * cfg.speed[1] + stormSway + gust;

    // background trail-fade
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle =
      "rgba(" +
      bgRgb.r +
      "," +
      bgRgb.g +
      "," +
      bgRgb.b +
      "," +
      cfg.trail.toFixed(3) +
      ")";
    ctx.fillRect(0, 0, W, H);

    // mist: faint fog band rising from the ground
    if (mistOn) {
      const g = ctx.createLinearGradient(0, H, 0, H * 0.45);
      g.addColorStop(
        0,
        "rgba(" +
          tintRgb.r +
          "," +
          tintRgb.g +
          "," +
          tintRgb.b +
          ",0.05)",
      );
      g.addColorStop(
        1,
        "rgba(" + tintRgb.r + "," + tintRgb.g + "," + tintRgb.b + ",0)",
      );
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.45, W, H * 0.55);
    }

    // lightning flash (storm)
    if (cfg.lightning && Math.random() < 0.004) flash = 1;
    flash *= 0.86;
    if (flash > 0.01) {
      ctx.fillStyle =
        "rgba(220,228,235," + (flash * 0.1).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }

    // drops
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      const near = 0.4 + 0.6 * d.layer;
      const speed =
        (cfg.speed[0] + (cfg.speed[1] - cfg.speed[0]) * d.seed) * near;
      const len =
        (cfg.len[0] + (cfg.len[1] - cfg.len[0]) * d.seed) *
        (0.6 + 0.6 * d.layer);
      const vx = wind * (0.5 + d.layer);
      const op = (0.1 + 0.42 * d.layer) * (mood === "storm" ? 0.9 : 1);

      d.x += vx;
      d.y += speed;

      const nx = d.x - vx * (len / speed);
      const ny = d.y - len;
      const grad = ctx.createLinearGradient(nx, ny, d.x, d.y);
      grad.addColorStop(
        0,
        "rgba(" + tintRgb.r + "," + tintRgb.g + "," + tintRgb.b + ",0)",
      );
      grad.addColorStop(
        1,
        "rgba(" +
          tintRgb.r +
          "," +
          tintRgb.g +
          "," +
          tintRgb.b +
          "," +
          op.toFixed(3) +
          ")",
      );
      ctx.strokeStyle = grad;
      ctx.lineWidth = cfg.w * (0.4 + 0.9 * d.layer);
      ctx.beginPath();
      ctx.moveTo(nx, ny);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();

      if (d.y > H) {
        if (
          splashOn &&
          d.layer > 0.55 &&
          Math.random() < 0.28 &&
          ripples.length < 90
        ) {
          ripples.push({
            x: d.x,
            y: H - 3,
            r: 0,
            max: rnd(8, 20) * d.layer,
            a: 0.16 + 0.18 * d.layer,
          });
        }
        Object.assign(d, makeDrop(true), { x: Math.random() * W });
      } else if (d.x < -40 || d.x > W + 40) {
        Object.assign(d, makeDrop(true), { x: vx > 0 ? -20 : W + 20 });
      }
    }

    // ripples
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = 1;
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.r += 0.9;
      rp.a *= 0.95;
      if (rp.a < 0.01 || rp.r > rp.max) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.strokeStyle =
        "rgba(" +
        tintRgb.r +
        "," +
        tintRgb.g +
        "," +
        tintRgb.b +
        "," +
        rp.a.toFixed(3) +
        ")";
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.3, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
    }

    // HUD readout (~3x/sec)
    if (hudFrame++ % 20 === 0) {
      const col =
        "rgb(" + tintRgb.r + "," + tintRgb.g + "," + tintRgb.b + ")";
      hudDot.style.background = col;
      hudDot.style.boxShadow = "0 0 6px " + col;
      hudLabel.textContent = mood + " · " + drops.length + " drops";
    }

    raf = requestAnimationFrame(frame);
  }

  function applyTint(hex) {
    if (/^#?[0-9a-f]{6}$/i.test((hex || "").trim())) {
      document.documentElement.style.setProperty("--drizzle-tint", hex);
    }
    readColors();
  }

  // Reflect current settings into the controls panel
  function syncPanel() {
    panel
      .querySelectorAll(".dz-seg[data-dz='mood'] button")
      .forEach((b) => {
        b.classList.toggle("active", b.dataset.val === settings.mood);
      });
    const range = panel.querySelector("input[data-dz='density']");
    if (range) range.value = settings.density;
    panel
      .querySelectorAll(".dz-swatches[data-dz='tint'] button")
      .forEach((b) => {
        b.classList.toggle(
          "active",
          b.dataset.val.toLowerCase() ===
            (settings.tint || "").toLowerCase(),
        );
      });
    panel
      .querySelector(".dz-toggle[data-dz='splash']")
      .classList.toggle("active", settings.splash !== false);
    panel
      .querySelector(".dz-toggle[data-dz='mist']")
      .classList.toggle("active", settings.mist !== false);
  }

  function persist() {
    try {
      localStorage.setItem("sanctum_drizzle", JSON.stringify(settings));
    } catch (e) {
      /* storage unavailable */
    }
  }

  function start() {
    canvas.style.display = "";
    ui.style.display = "";
    readColors();
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() {
    canvas.style.display = "none";
    ui.style.display = "none";
    panel.classList.add("hidden");
    hud.setAttribute("aria-expanded", "false");
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  function setTheme(theme) {
    theme === "dark" ? start() : stop();
  }
  function set(partial) {
    if (!partial || typeof partial !== "object") return;
    Object.assign(settings, partial);
    if ("tint" in partial) applyTint(settings.tint);
    persist();
    syncPanel();
  }

  // --- Controls panel + click interaction ---
  hud.addEventListener("click", () => {
    const open = panel.classList.toggle("hidden") === false;
    hud.setAttribute("aria-expanded", String(open));
  });
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-val], .dz-toggle");
    if (!btn) return;
    const group = btn.closest("[data-dz]");
    const key = group && group.dataset.dz;
    if (key === "mood") set({ mood: btn.dataset.val });
    else if (key === "tint") set({ tint: btn.dataset.val });
    else if (btn.dataset.dz === "splash")
      set({ splash: !(settings.splash !== false) });
    else if (btn.dataset.dz === "mist")
      set({ mist: !(settings.mist !== false) });
  });
  panel
    .querySelector("input[data-dz='density']")
    .addEventListener("input", (e) => {
      set({ density: parseFloat(e.target.value) });
    });

  // Click anywhere on the page adds a wind gust + a ground ripple.
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!raf) return; // only while active (dark theme, tab visible)
      if (isTipOpen()) return; // don't disturb the weather from inside the tip sheet
      gust += (Math.random() < 0.5 ? -1 : 1) * 2.2;
      if (ripples.length < 90)
        ripples.push({
          x: e.clientX,
          y: H - 4,
          r: 0,
          max: rnd(26, 46),
          a: 0.5,
        });
    },
    { passive: true },
  );

  window.addEventListener("resize", resize);
  applyTint(settings.tint);
  syncPanel();
  resize();
  setTheme(document.documentElement.getAttribute("data-theme") || "dark");

  return { setTheme, stop, start, set };
})();
