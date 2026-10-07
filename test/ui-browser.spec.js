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

let server, base, posts, aiEnabled = false;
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
      ? fs.readFileSync(file, "utf8").replace("__SANCTUM_CONFIG__", JSON.stringify({ categories, reactions, tipsEnabled: false, aiEnabled }))
      : fs.readFileSync(file);
    res.writeHead(200, { "Content-Type": mime, "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'" });
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
test.beforeEach(() => { posts = sample(); aiEnabled = false; });

function statsFixture(days = 30) {
  return {
    enabled: true, days, timezone: "UTC", totals: { pageviews: 18, reactions: 3 },
    daily: Array.from({ length: days }, (_, i) => ({ date: new Date(Date.UTC(2026, 9, 7 - days + i)).toISOString().slice(0, 10), pageviews: i === days - 1 ? 18 : 0, reactions: i === days - 1 ? 3 : 0 })),
    topPosts: [{ postId: "post_a", title: "A quiet morning", pageviews: 18 }],
    sources: [{ source: "direct / internal", pageviews: 18 }],
    reactions: { skull: 1, star: 2, bloom: 0, moon: 0 },
  };
}

async function mockApi(page) {
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const auth = req.headers().authorization === "Bearer test-token";
    const answer = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/analytics/pageview") return route.fulfill({ status: 204 });
    if (url.pathname === "/api/analytics/summary") {
      if (!auth) return answer({ error: "unauthorized" }, 401);
      return answer(statsFixture(Number(url.searchParams.get("days") || 30)));
    }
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

for (const theme of ["light", "dark", "moon"]) for (const width of [360, 1280]) test(`AI drafts, citations and rechecks in ${theme} ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  aiEnabled = true;
  await open(page, theme, "#/admin"); await login(page);
  await page.locator("#btn-new-post").click();
  const runId = "ai_" + "b".repeat(32);
  const draft = { title: "A careful start", category: "reflection", content: "Keep looking and begin slowly.", tags: ["morning"], citations: [{ chunkId: "chunk_a", quote: "A small, careful beginning." }] };
  const run = { runId, status: "passed", draft, sources: [{ chunkId: "chunk_a", postId: "post_a", title: "A quiet morning", text: "A small, careful beginning." }], evaluation: { passed: true, issues: [] }, usage: { inputTokens: 120, outputTokens: 80 }, elapsedMs: 2000 };
  await page.route("**/api/ai/**", async (route) => {
    if (route.request().url().endsWith("/evaluate")) {
      const body = route.request().postDataJSON();
      expect(body.runId).toBe(runId); expect(body.draft.content).toBe("My revision.");
      return route.fulfill({ json: { run: { ...run, runId: "ai_" + "c".repeat(32) } } });
    }
    return route.fulfill({ json: { run } });
  });
  await page.locator("#compose-ai summary").click();
  await page.locator("#ai-prompt").fill("A reflection on slow beginnings");
  await page.locator("#ai-generate").click();
  await expect(page.locator("#compose-post-title")).toHaveValue(draft.title);
  await expect(page.locator("#compose-status")).toHaveValue("draft");
  await expect(page.locator("#ai-status")).toContainText("Checks passed");
  await expect(page.locator("#ai-result a")).toHaveAttribute("href", "#/post/post_a");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#compose-content").fill("My revision.");
  await expect(page.locator("#ai-status")).toContainText("Text changed");
  await page.locator("#ai-evaluate").click();
  await expect(page.locator("#ai-status")).toContainText("Checks passed");
  const saved = page.waitForRequest((req) => req.url().endsWith("/api/posts") && req.method() === "POST");
  await page.locator("#btn-save").click();
  expect((await saved).postDataJSON().aiRunId).toBe("ai_" + "c".repeat(32));
  expect(errors).toEqual([]);
});

test("AI preserves edits during inference and handles failure", async ({ page }) => {
  aiEnabled = true;
  await open(page, "dark", "#/admin"); await login(page);
  await page.locator("#btn-new-post").click(); await page.locator("#compose-ai summary").click();
  let finish, started;
  const ready = new Promise((resolve) => { started = resolve; });
  await page.route("**/api/ai/draft", async (route) => {
    started(); await new Promise((resolve) => { finish = resolve; });
    return route.fulfill({ json: { run: { runId: "ai_" + "d".repeat(32), draft: { title: "Generated", category: "note", content: "Generated text", tags: [] }, evaluation: { passed: true }, sources: [] } } });
  });
  await page.locator("#ai-prompt").fill("An idea"); await page.locator("#ai-generate").click(); await ready;
  await page.locator("#compose-content").fill("My typing should survive"); finish();
  await expect(page.locator("#ai-status")).toContainText("Your edits are kept");
  await expect(page.locator("#compose-content")).toHaveValue("My typing should survive");
  await page.route("**/api/ai/draft", (route) => route.fulfill({ status: 502, json: { error: "AI provider unavailable." } }));
  await page.locator("#ai-generate").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible(); await page.locator("#confirm-yes").click();
  await expect(page.locator("#ai-status")).toHaveText("AI provider unavailable.");
  await expect(page.locator("#compose-content")).toHaveValue("My typing should survive");
});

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

test("analytics counts visits but excludes board filters and owner browsing", async ({ page }) => {
  const views = [];
  page.on("request", (req) => { if (req.url().endsWith("/api/analytics/pageview")) views.push(req.postDataJSON()); });
  await open(page);
  await expect.poll(() => views.length).toBe(1);
  await page.locator(".cat-tab[data-cat=poem]").click();
  await expect(page.locator(".post-card")).toHaveCount(1);
  await page.locator("#search-input").fill("rain");
  await expect(page).toHaveURL(/q=rain/);
  await expect(page.locator(".post-card")).toHaveCount(1);
  expect(views).toHaveLength(1);
  await page.locator(".post-card").click();
  await expect.poll(() => views.length).toBe(2);
  expect(views[1]).toMatchObject({ target: "post", postId: "post_b" });
  await page.locator("#btn-post-back").click();
  await expect.poll(() => views.length).toBe(3);
  await page.reload();
  await expect.poll(() => views.length).toBe(4);
  await page.evaluate(() => { location.hash = "#/post/missing"; });
  await expect(page.locator("#post-content")).toContainText("post not found");
  expect(views).toHaveLength(4);
  await page.evaluate(() => { location.hash = "#/admin"; });
  await login(page);
  await page.evaluate(() => { location.hash = "#/post/post_a"; });
  await expect(page.locator(".post-full-title")).toContainText("A quiet morning");
  expect(views).toHaveLength(4);
});

test("analytics collection failure leaves content usable and strips referrer URLs", async ({ page }) => {
  await mockApi(page);
  const events = [];
  await page.route("**/api/analytics/pageview", async (route) => {
    events.push(route.request().postDataJSON());
    await route.abort();
  });
  await page.goto(base, { referer: "https://news.example/private?secret=value" });
  await expect(page.locator(".post-card")).toHaveCount(2);
  await expect.poll(() => events.length).toBe(1);
  expect(events[0]).toEqual({ target: "board", referrer: "news.example" });
  await page.locator(".post-card").first().click();
  await expect(page.locator(".post-full-title")).toContainText("A quiet morning");
  await expect.poll(() => events.length).toBe(2);
  expect(events[1].referrer).toBe("news.example");
});

test("rapid post navigation discards superseded loads and pageviews", async ({ page }) => {
  await open(page);
  const views = [];
  page.on("request", (req) => { if (req.url().endsWith("/api/analytics/pageview")) views.push(req.postDataJSON()); });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let requested = false;
  await page.route("**/api/posts/post_a", async (route) => {
    requested = true;
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ post: sample()[0] }) });
  });
  await page.evaluate(() => { location.hash = "#/post/post_a"; });
  await expect.poll(() => requested).toBe(true);
  await page.evaluate(() => { location.hash = "#/post/post_b"; });
  await expect(page.locator(".post-full-title")).toContainText("After the rain");
  release();
  await expect.poll(() => views.filter((v) => v.target === "post").length).toBe(1);
  expect(views.find((v) => v.target === "post").postId).toBe("post_b");
  await expect(page.locator(".post-full-title")).toContainText("After the rain");
});

test("stats handles ranges, retries, empty and disabled states, and clears on logout", async ({ page }) => {
  await open(page, "light", "#/admin");
  await expect(page.locator("#stats-view")).toBeHidden();
  await login(page);
  await page.locator("#btn-admin-stats").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".stats-cards")).toContainText("18");
  await expect(page.locator("#stats-range")).toHaveValue("30");
  await page.locator("#stats-range").selectOption("7");
  await expect(page.locator(".stats-bar")).toHaveCount(7);
  await page.locator("#stats-content summary").click();
  await expect(page.locator(".stats-table-scroll tbody tr")).toHaveCount(7);
  let mode = "error";
  await page.route("**/api/analytics/summary?**", async (route) => {
    const data = statsFixture(90);
    if (mode === "error") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "failed" }) });
    if (mode === "empty") {
      data.totals = { pageviews: 0, reactions: 0 };
      data.daily.forEach((d) => { d.pageviews = 0; d.reactions = 0; });
      data.topPosts = []; data.sources = []; data.reactions = {};
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mode === "disabled" ? { enabled: false } : data) });
  });
  await page.locator("#stats-range").selectOption("90");
  await expect(page.locator("#stats-status")).toHaveText("could not load stats");
  mode = "empty";
  await page.locator("#stats-retry").click();
  await expect(page.locator("#stats-status")).toContainText("no activity");
  await expect(page.locator(".stats-bar")).toHaveCount(90);
  mode = "disabled";
  await page.locator("#stats-range").selectOption("30");
  await expect(page.locator("#stats-status")).toHaveText("analytics is disabled");
  await expect(page.locator("#stats-content")).toBeEmpty();
  await page.locator("#btn-admin-logout").click();
  await expect(page.locator("#stats-content")).toBeEmpty();
  expect(await page.evaluate(() => sessionStorage.getItem("sanctum_admin_token"))).toBeNull();
});

test("stats ignores stale range responses and responses after navigation", async ({ page }) => {
  await open(page, "dark", "#/admin");
  await login(page);
  await page.locator("#btn-admin-stats").click();
  await expect(page.locator(".stats-bar")).toHaveCount(30);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let requested = false;
  await page.route("**/api/analytics/summary?days=7", async (route) => {
    requested = true;
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(statsFixture(7)) });
  });
  await page.locator("#stats-range").selectOption("7");
  await expect.poll(() => requested).toBe(true);
  await page.locator("#stats-range").selectOption("90");
  await expect(page.locator(".stats-bar")).toHaveCount(90);
  release();
  await expect(page.locator(".stats-bar")).toHaveCount(90);
  let releaseAfterNavigation;
  const heldAfterNavigation = new Promise((resolve) => { releaseAfterNavigation = resolve; });
  let requestedAfterNavigation = false;
  await page.route("**/api/analytics/summary?days=30", async (route) => {
    requestedAfterNavigation = true;
    await heldAfterNavigation;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(statsFixture()) });
  });
  await page.locator("#stats-range").selectOption("30");
  await expect.poll(() => requestedAfterNavigation).toBe(true);
  await page.locator("#btn-admin-posts").click();
  releaseAfterNavigation();
  await expect(page.locator("#stats-content")).toBeEmpty();
  await expect(page.locator("#admin-list-view")).toBeVisible();
});

for (const theme of ["light", "dark", "moon"]) {
  for (const width of [360, 1280]) {
    test(`stats responsive ${theme} ${width}`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 844 });
      await open(page, theme, "#/admin");
      await login(page);
      await page.locator("#btn-admin-stats").click();
      await expect(page.locator(".stats-cards")).toBeVisible();
      await expect(page.locator("#stats-view")).toContainText("A quiet morning");
      await expect(page.locator(".stats-chart")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("stats.png") });
    });
  }
}

test("analytics excludes pagination and failed or superseded board loads", async ({ page }) => {
  await mockApi(page);
  const views = [];
  page.on("request", (req) => { if (req.url().endsWith("/api/analytics/pageview")) views.push(req.postDataJSON()); });
  await page.route("**/api/posts", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ posts: sample().slice(0, 2), hasMore: true, nextCursor: "older" }) }));
  await page.route("**/api/posts?before=older", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ posts: [{ ...sample()[2], status: "published" }], hasMore: false }) }));
  await page.goto(base);
  await expect.poll(() => views.length).toBe(1);
  await page.locator("#load-more").click();
  await expect(page.locator(".post-card")).toHaveCount(3);
  expect(views).toHaveLength(1);
  await page.route("**/api/posts", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "failed" }) }));
  await page.reload();
  await expect(page.locator("#board-error")).toContainText("could not load posts");
  expect(views).toHaveLength(1);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let requested = false;
  await page.route("**/api/posts", async (route) => {
    requested = true;
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ posts: sample().slice(0, 2), hasMore: false }) });
  });
  await page.reload();
  await expect.poll(() => requested).toBe(true);
  await page.evaluate(() => { location.hash = "#/post/post_a"; });
  await expect(page.locator(".post-full-title")).toContainText("A quiet morning");
  await expect.poll(() => views.length).toBe(2);
  release();
  expect(views[1]).toMatchObject({ target: "post", postId: "post_a" });
  await expect(page.locator("#post-view")).toBeVisible();
});

// --- Navigation, error states and unsaved-compose guard ---
test("search replaces history; one Back leaves the search", async ({ page }) => {
  await open(page);
  await expect(page.locator(".post-card")).toHaveCount(2);
  const len0 = await page.evaluate(() => history.length);
  await page.locator("#search-input").pressSequentially("ra", { delay: 400 });
  await page.locator("#search-input").pressSequentially("in", { delay: 400 });
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/q=rain/);
  expect(await page.evaluate(() => history.length)).toBe(len0 + 1);
  await expect(page.locator(".post-card")).toHaveCount(1);
  await page.goBack();
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.locator(".post-card")).toHaveCount(2);
});

test("back from a post restores filter and title; scroll restored", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await open(page, "light", "#/?tag=weather");
  await expect(page.locator(".post-card")).toHaveCount(1);
  await page.evaluate(() => { document.body.style.paddingBottom = "2000px"; window.scrollTo(0, 120); });
  await page.locator(".post-card").first().click();
  await expect(page.locator(".post-full-title")).toHaveText("After the rain");
  await expect(page).toHaveTitle("After the rain · sanctum");
  await page.locator("#btn-post-back").click();
  await expect(page).toHaveURL(/tag=weather/);
  await expect(page).toHaveTitle("sanctum");
  await expect.poll(() => page.evaluate(() => Math.abs(window.scrollY - 120) <= 2)).toBe(true);
});

test("back after older/newer jump returns to the last board hash", async ({ page }) => {
  await open(page, "light", "#/?category=thought");
  await page.locator(".post-card").first().click();
  await page.locator(".post-nav-card").first().click();
  await expect(page.locator(".post-full-title")).toHaveText("After the rain");
  await page.locator("#btn-post-back").click();
  await expect(page).toHaveURL(/category=thought/);
});

test("post: 404 vs network/server error with retry", async ({ page }) => {
  await open(page, "light", "#/post/nope");
  await expect(page.locator("#post-content")).toContainText("post not found");
  let fail = true;
  await page.route("**/api/posts/post_a", (r) => fail ? r.fulfill({ status: 502, contentType: "text/html", body: "<html>bad gateway</html>" }) : r.fallback());
  await page.goto(base + "/#/post/post_a");
  await expect(page.locator("#post-content")).toContainText("could not load post");
  fail = false;
  await page.locator("#btn-post-retry").click();
  await expect(page.locator(".post-full-title")).toHaveText("A quiet morning");
});

test("compose: dirty cancel asks to discard; Ctrl+S saves", async ({ page }) => {
  await open(page, "light", "#/admin");
  await login(page);
  await page.locator("#btn-new-post").click();
  await page.locator("#btn-cancel-compose").click();
  await expect(page.locator("#confirm-overlay")).toBeHidden();
  await expect(page.locator("#admin-list-view")).toBeVisible();
  await page.locator("#btn-new-post").click();
  await page.locator("#compose-post-title").fill("Draft title");
  await page.locator("#btn-cancel-compose").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await expect(page.locator("#confirm-heading")).toHaveText("Discard changes?");
  await page.locator("#btn-confirm-cancel").click();
  await expect(page.locator("#compose-post-title")).toHaveValue("Draft title");
  await page.locator("#admin-view h1 a").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await page.locator("#btn-confirm-cancel").click();
  await expect(page).toHaveURL(/#\/admin/);
  await page.locator("#compose-content").fill("body");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#admin-list-view")).toBeVisible();
  await expect(page.locator(".admin-row-title").first()).toHaveText("Draft title");
});

test("admin list: failed load shows retry, edit failure shows inline error", async ({ page }) => {
  let fail = true;
  await open(page, "light", "#/admin");
  await page.route((u) => u.pathname === "/api/posts" && u.searchParams.get("status") === "all", (r) => fail ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }) : r.fallback());
  await login(page);
  await expect(page.locator("#admin-post-list")).toContainText("could not load posts");
  fail = false;
  await page.locator("[data-action=retry]").click();
  await expect(page.locator(".admin-row")).toHaveCount(3);
  await page.route("**/api/posts/post_a", (r) => r.fulfill({ status: 500, contentType: "text/plain", body: "oops" }));
  await page.locator('.admin-row [data-action=edit][data-postid=post_a]').first().click();
  await expect(page.locator("#admin-list-error")).toHaveText("could not open post: request failed (500)");
});

test("typed search survives a tab hashchange that lands during the debounce", async ({ page }) => {
  await open(page, "light", "#/?category=poem");
  await expect(page.locator(".post-card")).toHaveCount(1);
  // The hashchange fires after the input event, so route() rewrites the input
  // from the hash before the debounced search runs.
  await page.evaluate(() => {
    location.hash = "#/";
    const input = document.getElementById("search-input");
    input.value = "quiet";
    input.dispatchEvent(new Event("input"));
  });
  await expect(page).toHaveURL(/q=quiet/);
});

test("browser Back out of dirty compose asks first; keeping restores the admin URL", async ({ page }) => {
  await open(page, "light", "#/");
  await page.evaluate(() => { location.hash = "#/admin"; });
  await login(page);
  await page.locator("#btn-new-post").click();
  await page.locator("#compose-post-title").fill("Unsaved");
  await page.goBack();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await expect(page).toHaveURL(/#\/admin/);
  await page.locator("#btn-confirm-cancel").click();
  await expect(page.locator("#compose-post-title")).toHaveValue("Unsaved");
  await page.goBack();
  await page.locator("#confirm-yes").click();
  await expect(page.locator("#board-view")).toBeVisible();
  await expect(page).not.toHaveURL(/admin/);
});

test("Markdown preview links are not intercepted by the compose guard", async ({ page }) => {
  await open(page, "light", "#/admin");
  await login(page);
  await page.locator("#btn-new-post").click();
  await page.locator("#compose-content").fill("[out](https://example.com/)");
  await page.locator(".compose-mode [data-mode=preview]").click();
  const popup = page.waitForEvent("popup");
  await page.locator("#compose-preview a").click();
  await (await popup).close();
  await expect(page.locator("#confirm-overlay")).toBeHidden();
  await expect(page).toHaveURL(/#\/admin/);
});

test("a malformed success body is an error, not an empty result", async ({ page }) => {
  await open(page, "light", "#/admin");
  await login(page);
  await page.route("**/api/posts/post_a", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"post":' }));
  await page.locator('.admin-row [data-action=edit][data-postid=post_a]').first().click();
  await expect(page.locator("#admin-list-error")).toHaveText("could not open post: unexpected response from server");
  await expect(page.locator("#compose-section")).toBeHidden();
});

test("search after Back pushes a new entry instead of replacing the board", async ({ page }) => {
  await open(page);
  await page.locator("#search-input").fill("rain");
  await expect(page).toHaveURL(/q=rain/);
  await page.goBack();
  await expect(page).not.toHaveURL(/q=/);
  await page.locator("#search-input").fill("quiet");
  await expect(page).toHaveURL(/q=quiet/);
  await page.goBack();
  await expect(page).toHaveURL(/\/#\/$/);
});

test("in-app back from a post reached by browser Back goes to the board", async ({ page }) => {
  await open(page, "light", "#/?category=thought");
  await page.locator(".post-card").first().click();
  await page.locator(".post-nav-card").first().click();
  await expect(page.locator(".post-full-title")).toHaveText("After the rain");
  await page.locator("#btn-post-back").click();
  await expect(page).toHaveURL(/category=thought/);
  await page.goBack();
  await expect(page.locator(".post-full-title")).toHaveText("After the rain");
  await page.locator("#btn-post-back").click();
  await expect(page).toHaveURL(/category=thought/);
  await expect(page.locator("#board-view")).toBeVisible();
});

test("returning to the board keeps load-more pages so scroll can be restored", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await mockApi(page);
  await page.route((u) => u.pathname === "/api/posts" && !u.searchParams.has("before"), (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ posts: sample().slice(0, 2), hasMore: true, nextCursor: "older" }) }));
  await page.route("**/api/posts?before=older", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ posts: [{ ...sample()[2], status: "published" }], hasMore: false }) }));
  await page.goto(base + "/#/");
  await page.locator("#load-more").click();
  await expect(page.locator(".post-card")).toHaveCount(3);
  await page.locator(".post-card").nth(2).scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(0);
  await page.locator(".post-card").nth(2).click();
  await expect(page.locator(".post-full-title")).toHaveText("Unfinished note");
  await page.locator("#btn-post-back").click();
  await expect(page.locator(".post-card")).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
});

test("an AI draft loaded from recent drafts counts as unsaved compose", async ({ page }) => {
  aiEnabled = true;
  await open(page, "light", "#/admin"); await login(page);
  await page.locator("#btn-new-post").click(); await page.locator("#compose-ai summary").click();
  const run = { runId: "ai_" + "e".repeat(32), status: "passed", draft: { title: "From history", category: "note", content: "Recovered text", tags: [] }, evaluation: { passed: true, issues: [] }, sources: [] };
  await page.route("**/api/ai/runs", (route) => route.fulfill({ json: { runs: [run] } }));
  await page.route(`**/api/ai/runs/${run.runId}`, (route) => route.fulfill({ json: { run } }));
  await page.locator("#ai-history").click();
  await page.locator("#ai-runs button").click();
  await expect(page.locator("#compose-post-title")).toHaveValue("From history");
  await page.locator("#btn-cancel-compose").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await expect(page.locator("#confirm-heading")).toHaveText("Discard changes?");
});

test("logout from dirty compose asks first", async ({ page }) => {
  await open(page, "light", "#/admin"); await login(page);
  await page.locator("#btn-new-post").click();
  await page.locator("#compose-post-title").fill("Unsaved");
  await page.locator("#btn-admin-logout").click();
  await expect(page.locator("#confirm-overlay")).toBeVisible();
  await page.locator("#btn-confirm-cancel").click();
  await expect(page.locator("#compose-post-title")).toHaveValue("Unsaved");
  await expect(page).toHaveURL(/#\/admin/);
});
