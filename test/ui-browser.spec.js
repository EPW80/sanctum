const { test, expect } = require("@playwright/test");
const { createServer } = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", locale: "en-US", timezoneId: "America/Los_Angeles" });
test.describe.configure({ mode: "serial" });

const root = path.join(__dirname, "..", "public");
const categories = ["thought", "reflection", "poem", "story", "lyric", "sketch", "sound", "note"];
const reactions = [
  { key: "skull", glyph: "☠", label: "appreciate" },
  { key: "star", glyph: "✦", label: "shine" },
  { key: "bloom", glyph: "❀", label: "bloom" },
  { key: "moon", glyph: "☾", label: "linger" },
];
const sample = () => [
  { postId: "post_a", title: "A quiet morning", category: "thought", content: "## First light\n\nA small, careful beginning.\n\n> Keep looking.",
    tags: ["morning"], createdAt: "2026-09-28T16:00:00.000Z", updatedAt: "2026-09-28T16:00:00.000Z", status: "published", publishAt: null, reactions: { skull: 2, star: 1 }, viewCount: 8, media: [], mediaCount: 0 },
  { postId: "post_b", title: "After the rain", category: "poem", content: "Rain leaves the pavement shining.\n\nAnd then the sun arrives.",
    tags: ["weather"], createdAt: "2026-09-19T16:00:00.000Z", updatedAt: "2026-09-19T16:00:00.000Z", status: "published", publishAt: null, reactions: { skull: 0 }, viewCount: 2, media: [], mediaCount: 0 },
  { postId: "post_c", title: "Unfinished note", category: "note", content: "This is still being written.",
    tags: [], createdAt: "2026-08-02T16:00:00.000Z", updatedAt: "2026-08-02T16:00:00.000Z", status: "draft", publishAt: null, reactions: {}, viewCount: 0, media: [], mediaCount: 0 },
];

let server, base, posts;
test.beforeAll(async () => {
  server = createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); }
    catch { res.writeHead(400).end(); return; }
    if (pathname === "/") pathname = "/index.html";
    const file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(`${root}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end(); return;
    }
    const ext = path.extname(file);
    const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".ico": "image/x-icon" }[ext] || "application/octet-stream";
    const data = ext === ".html"
      ? fs.readFileSync(file, "utf8").replace("__SANCTUM_CONFIG__", JSON.stringify({ categories, reactions, tipsEnabled: false }))
      : fs.readFileSync(file);
    res.writeHead(200, { "Content-Type": mime, "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'" });
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
test.beforeEach(() => { posts = sample(); });

async function mockApi(page) {
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const auth = req.headers().authorization === "Bearer test-token";
    const answer = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/auth/check") return answer(auth ? { ok: true } : { error: "invalid token" }, auth ? 200 : 401);
    if (url.pathname === "/api/counts") {
      const publicPosts = posts.filter((p) => p.status !== "draft" && (!p.publishAt || p.publishAt <= new Date().toISOString()));
      const counts = { all: publicPosts.length };
      categories.forEach((c) => { counts[c] = publicPosts.filter((p) => p.category === c).length; });
      return answer({ counts });
    }
    if (url.pathname === "/api/posts" && method === "GET") {
      let shown = posts.filter((p) => url.searchParams.get("status") === "all" && auth || p.status !== "draft" && (!p.publishAt || p.publishAt <= new Date().toISOString()));
      for (const [key, prop] of [["category", "category"], ["tag", "tags"]]) {
        const value = url.searchParams.get(key);
        if (value) shown = shown.filter((p) => key === "tag" ? p[prop].includes(value) : p[prop] === value);
      }
      const q = url.searchParams.get("q")?.toLowerCase();
      if (q) shown = shown.filter((p) => `${p.title} ${p.content}`.toLowerCase().includes(q));
      return answer({ posts: shown.map(({ media, ...p }) => ({ ...p, mediaCount: media.length })), hasMore: false, nextCursor: null });
    }
    if (url.pathname === "/api/posts" && method === "POST") {
      if (!auth) return answer({ error: "unauthorized" }, 401);
      const body = req.postDataJSON();
      posts.unshift({ ...body, postId: "post_new", createdAt: "2026-09-29T16:00:00.000Z", updatedAt: "2026-09-29T16:00:00.000Z", reactions: {}, viewCount: 0 });
      return answer({ post: posts[0] }, 201);
    }
    const match = /^\/api\/posts\/([^/]+)(\/react)?$/.exec(url.pathname);
    if (match) {
      const p = posts.find((item) => item.postId === match[1]);
      if (!p) return answer({ error: "not found" }, 404);
      if (match[2]) {
        const type = req.postDataJSON().type;
        p.reactions[type] = (p.reactions[type] || 0) + 1;
        return answer({ reactions: p.reactions });
      }
      if (method === "GET") {
        const publicPosts = posts.filter((item) => item.status !== "draft");
        const i = publicPosts.findIndex((item) => item.postId === p.postId);
        return answer({ post: p, prev: publicPosts[i + 1] || null, next: publicPosts[i - 1] || null });
      }
      if (!auth) return answer({ error: "unauthorized" }, 401);
      if (method === "DELETE") { posts = posts.filter((item) => item !== p); return answer({ ok: true }); }
      if (method === "PUT") { Object.assign(p, req.postDataJSON()); return answer({ post: p }); }
    }
    return answer({ error: "not found" }, 404);
  });
}

async function open(page, theme = "light", hash = "#/") {
  await mockApi(page);
  await page.addInitScript((selected) => {
    if (!localStorage.getItem("sanctum_theme")) localStorage.setItem("sanctum_theme", selected);
  }, theme);
  await page.goto(base + "/" + hash);
  await page.evaluate(() => document.fonts.ready);
}

async function login(page) {
  await page.locator("#admin-token-input").fill("test-token");
  await page.locator("#form-admin-login button[type=submit]").click();
  await expect(page.locator("#admin-panel")).toBeVisible();
}

test("board filters, navigation, and theme persistence", async ({ page }) => {
  await open(page);
  await expect(page.locator(".post-card")).toHaveCount(2);
  await page.locator(".cat-tab[data-cat=poem]").click();
  await expect(page.locator(".post-card")).toHaveCount(1);
  await expect(page.locator(".post-card")).toContainText("After the rain");
  await page.locator(".cat-tab[data-cat='']").click();
  await page.locator("#search-input").fill("quiet");
  await expect(page).toHaveURL(/q=quiet/);
  await expect(page.locator(".post-card")).toHaveCount(1);
  await expect(page.locator(".post-card")).toContainText("A quiet morning");
  await page.locator(".post-card").first().click();
  await expect(page.locator("#post-view")).toBeVisible();
  await page.locator("#btn-theme-post").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("post reactions, tags, and neighbouring links", async ({ page }) => {
  await open(page, "light", "#/post/post_a");
  await expect(page.locator(".post-full-title")).toHaveText("A quiet morning");
  await page.locator(".react-btn[data-type=skull]").click();
  await expect(page.locator(".react-btn[data-type=skull]")).toBeDisabled();
  await expect(page.locator(".react-btn[data-type=skull] .react-count")).toHaveText("3");
  await page.locator(".post-tag").click();
  await expect(page).toHaveURL(/tag=morning/);
  await page.locator(".tag-pill").click();
  await expect(page).not.toHaveURL(/tag=morning/);
  await page.goto(base + "/#/post/post_a");
  await page.locator(".nav-older").click();
  await expect(page.locator(".post-full-title")).toHaveText("After the rain");
});

test("reaction failures roll back and broken audio disables its controls", async ({ page }) => {
  posts[0].media.push({ id: "audio_1", type: "audio/mpeg", url: "data:audio/mpeg;base64,broken" });
  await open(page, "light", "#/post/post_a");
  await expect(page.locator(".audio-play")).toBeDisabled();
  await page.route("**/api/posts/post_a/react", (route) => route.fulfill({ status: 503,
    contentType: "application/json", body: JSON.stringify({ error: "temporarily unavailable" }) }));
  await page.locator(".react-btn[data-type=star]").click();
  await expect(page.locator(".react-btn[data-type=star]")).toBeEnabled();
  await expect(page.locator(".react-btn[data-type=star] .react-count")).toHaveText("1");
});

test("admin compose, validation, preview, and modal keyboard behavior", async ({ page }) => {
  await open(page, "light", "#/admin");
  await page.locator("#admin-token-input").fill("bad-token");
  await page.locator("#form-admin-login button[type=submit]").click();
  await expect(page.locator("#admin-login-error")).toContainText("invalid token");
  await login(page);
  await expect(page.locator(".admin-row")).toHaveCount(3);
  await expect(page.locator("#admin-tabs [data-filter=all]")).toContainText("3");
  await page.locator("#admin-tabs [data-filter=draft]").click();
  await expect(page.locator(".admin-row")).toHaveCount(1);
  await page.locator("#admin-tabs [data-filter=all]").click();
  await page.locator("#btn-new-post").click();
  await page.locator("#btn-save").click();
  await expect(page.locator("#compose-error")).toContainText("title is required");
  await page.locator("#compose-post-title").fill("A new page");
  await page.locator("#compose-content").fill("## Hello\n\nA new entry.");
  await page.locator("#btn-moon-admin").click();
  await expect(page.locator("#compose-post-title")).toHaveValue("A new page");
  await expect(page.locator("#compose-content")).toHaveValue("## Hello\n\nA new entry.");
  await page.locator("#btn-moon-admin").click();
  await page.locator(".compose-mode [data-mode=preview]").click();
  await expect(page.locator("#compose-preview h2")).toHaveText("Hello");
  await page.locator("#compose-status").selectOption("schedule");
  await expect(page.locator("#btn-save")).toHaveText("schedule");
  await page.locator("#btn-save").click();
  await expect(page.locator("#compose-error")).toContainText("pick a valid publish date/time");
  await page.locator("#compose-status").selectOption("now");
  await page.locator("#btn-save").click();
  await expect(page.locator(".admin-row")).toHaveCount(4);
  await page.locator(".admin-row").filter({ hasText: "A new page" }).locator("[data-action=delete]").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await expect(page.locator("#admin-view")).toHaveAttribute("inert", "");
  await expect(page.locator("#btn-confirm-cancel")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#confirm-yes")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#confirm-overlay")).toBeHidden();
  await expect(page.locator("#admin-view")).not.toHaveAttribute("inert", "");
  await expect(page.locator(".admin-row").filter({ hasText: "A new page" }).locator("[data-action=delete]")).toBeFocused();
  await page.locator(".admin-row").filter({ hasText: "A new page" }).locator("[data-action=delete]").click();
  await page.locator("#confirm-yes").click();
  await expect(page.locator(".admin-row")).toHaveCount(3);
});

test("compose media enforces ten files and supports removal", async ({ page }) => {
  await open(page, "light", "#/admin");
  await login(page);
  await page.locator("#btn-new-post").click();
  await page.locator("#media-file-input").setInputFiles(Array.from({ length: 11 }, (_, i) => ({
    name: `image-${i}.png`, mimeType: "image/png", buffer: Buffer.from("not-a-real-png"),
  })));
  await expect(page.locator(".media-tile")).toHaveCount(10);
  await expect(page.locator("#media-add")).toHaveCount(0);
  await page.locator(".media-remove").first().click();
  await expect(page.locator(".media-tile")).toHaveCount(9);
  await expect(page.locator("#media-add")).toBeVisible();
});

test("semantic text and destructive actions meet AA contrast", async ({ page }) => {
  await open(page);
  for (const theme of ["light", "dark", "moon"]) {
    await page.evaluate((selected) => { document.documentElement.dataset.theme = selected; }, theme);
    const ratios = await page.evaluate(() => {
      const color = (background, foreground) => {
        const el = document.createElement("span");
        el.style.backgroundColor = `var(${background})`;
        el.style.color = `var(${foreground})`;
        document.body.append(el);
        const css = getComputedStyle(el);
        const result = [css.backgroundColor, css.color];
        el.remove();
        return result;
      };
      const luminance = (rgb) => {
        const values = rgb.match(/[\d.]+/g).slice(0, 3).map((n) => Number(n) / 255)
          .map((n) => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
        return .2126 * values[0] + .7152 * values[1] + .0722 * values[2];
      };
      return [["--bg", "--ink"], ["--bg", "--ink-dim"], ["--bg-surface", "--ink-dim"],
        ["--bg", "--error"], ["--error", "--on-error"], ["--tip-sheet-bg", "--tip-faint"]]
        .map(([bg, fg]) => {
          const [a, b] = color(bg, fg).map(luminance);
          return { pair: `${bg}/${fg}`, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
        });
    });
    for (const { pair, ratio } of ratios) expect(ratio, `${theme} ${pair}`).toBeGreaterThanOrEqual(4.5);
  }
});

test("moon uses the 2D fallback when WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === "webgl2" ? null : original.call(this, kind, ...args);
    };
  });
  await open(page, "moon");
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "moon");
  await expect(page.locator("#moon-canvas")).toBeVisible();
  await expect(page.locator("#moon-hud .label")).toContainText("moon ·");
});

test("moon loads WebGL lazily and releases it on exit", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "no-preference" });
  const page = await context.newPage();
  const loaded = [];
  page.on("request", (request) => {
    if (request.url().includes("three.module.min.js")) loaded.push(request.url());
  });
  await open(page, "light");
  expect(loaded).toHaveLength(0);
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("#moon-gl-canvas")).toBeVisible();
  expect(loaded).toHaveLength(1);
  await expect(page.locator("#moon-canvas")).toBeHidden();
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("#moon-gl-canvas")).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "none");
  await context.close();
});

test("moon falls back if its module request or WebGL context fails", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "no-preference" });
  const page = await context.newPage();
  await open(page, "light");
  await page.route("**/vendor/three-r160/three.module.min.js", (route) => route.abort());
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("#moon-canvas")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "moon");
  await context.close();

  const second = await browser.newContext({ reducedMotion: "no-preference" });
  const secondPage = await second.newPage();
  await open(secondPage, "moon");
  await expect(secondPage.locator("#moon-gl-canvas")).toBeVisible();
  await secondPage.evaluate(() => {
    const canvas = document.getElementById("moon-gl-canvas");
    const gl = canvas.getContext("webgl2");
    gl.getExtension("WEBGL_lose_context").loseContext();
  });
  await expect(secondPage.locator("#moon-canvas")).toBeVisible();
  await expect(secondPage.locator("#moon-gl-canvas")).toBeHidden();
  await second.close();
});

test("legacy theme is migrated before render and ambient modes pause in hidden tabs", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockApi(page);
  await page.addInitScript(() => {
    localStorage.removeItem("sanctum_theme");
    localStorage.setItem("exxk_theme", "moon");
    localStorage.setItem("exxk_moon_prev", "light");
  });
  await page.goto(base);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "moon");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("sanctum_moon_prev"))).toBe("light");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("exxk_theme"))).toBeNull();
  await expect(page.locator("#moon-canvas")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("#moon-canvas")).toBeHidden();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("#moon-canvas")).toBeVisible();
  await expect(page.locator("#drizzle-canvas")).toBeHidden();
  await expect(page.locator("#sun-canvas")).toBeHidden();
});

test("drizzle preferences persist across moon transitions and reloads", async ({ page }) => {
  await open(page, "dark");
  await page.locator("#drizzle-hud").click();
  await page.locator(".dz-seg [data-val=rain]").click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("sanctum_drizzle")).mood)).toBe("rain");
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("#drizzle-canvas")).toBeHidden();
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "drizzle");
  await page.reload();
  await page.locator("#drizzle-hud").click();
  await expect(page.locator(".dz-seg [data-val=rain]")).toHaveClass(/active/);
});

test("sun and moon restore their prior theme without overlapping canvases", async ({ page }) => {
  await open(page, "dark");
  await expect(page.locator("#drizzle-canvas")).toBeVisible();
  await page.locator("#btn-sun-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "sun");
  await expect(page.locator("#sun-canvas")).toBeVisible();
  await expect(page.locator("#drizzle-canvas")).toBeHidden();
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "moon");
  await expect(page.locator("#sun-canvas")).toBeHidden();
  await page.locator("#btn-sun-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "sun");
  await page.locator("#btn-sun-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "moon");
  await page.locator("#btn-moon-board").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#drizzle-canvas")).toBeVisible();
});

for (const [name, width, height] of [["desktop", 1280, 800], ["mobile", 390, 844]]) {
  for (const theme of ["light", "dark", "moon"]) {
    for (const screen of ["board", "post", "login", "admin", "compose", "delete"]) {
      test(`visual ${name} ${theme} ${screen}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.clock.install({ time: new Date("2026-10-03T22:00:00.000Z") });
        await page.addInitScript(() => {
          let seed = 98765;
          Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
        });
        await open(page, theme, screen === "post" ? "#/post/post_a" : ["login", "admin", "compose", "delete"].includes(screen) ? "#/admin" : "#/");
        if (["admin", "compose", "delete"].includes(screen)) await login(page);
        if (screen === "compose") await page.locator("#btn-new-post").click();
        if (screen === "delete") await page.locator(".admin-row [data-action=delete]").first().click();
        const ready = { board: ".post-card", post: ".post-full-title", login: ".admin-login",
          admin: ".admin-row", compose: "#compose-section", delete: "#confirm-overlay" }[screen];
        await expect(page.locator(ready).first()).toBeVisible();
        await expect(page).toHaveScreenshot(`${name}-${theme}-${screen}.png`, { animations: "disabled", caret: "hide", maxDiffPixelRatio: .01 });
      });
    }
  }
}
