// Unit tests for the pure frontend modules in public/js (no DOM, no server needed).
// The modules are ES modules, so they're loaded with dynamic import().
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (f) => import(pathToFileURL(path.join(__dirname, "..", "public", "js", f)));
let utils, md, params, moon;
before(async () => {
  [utils, md, params, moon] = await Promise.all([
    load("utils.js"),
    load("markdown.js"),
    load("board-params.js"),
    load("moon-phase.js"),
  ]);
});

describe("escHtml", () => {
  test("escapes & < > and nbsp", () => {
    assert.equal(utils.escHtml(`a & b <i>"x"</i> `), `a &amp; b &lt;i&gt;"x"&lt;/i&gt;&nbsp;`);
  });
  test("falsy input becomes empty string", () => {
    for (const v of [undefined, null, "", 0, false]) assert.equal(utils.escHtml(v), "");
  });
  test("does not double-escape on a single pass", () => {
    assert.equal(utils.escHtml("&lt;"), "&amp;lt;");
  });
});

describe("escAttr", () => {
  test("escapes quotes in addition to escHtml", () => {
    assert.equal(utils.escAttr(`a"b'c<d>&`), "a&quot;b&#39;c&lt;d&gt;&amp;");
  });
  test("a value cannot close the attribute it is placed in", () => {
    const html = `<a data-x="${utils.escAttr('" onmouseover="alert(1)')}">`;
    assert.equal((html.match(/"/g) || []).length, 2, html);
    assert.doesNotMatch(html, /" onmouseover=/);
  });
  test("falsy input becomes empty string", () => {
    assert.equal(utils.escAttr(undefined), "");
  });
  test("mediaTypeHtml keeps a hostile src inside its attribute", () => {
    const html = utils.mediaTypeHtml("image/png", '/x.png" onerror="alert(1)', "full");
    assert.doesNotMatch(html, /" onerror=/);
    assert.equal((html.match(/"/g) || []).length, 4, html); // src="..." alt=""
  });
});

describe("renderMarkdown", () => {
  const r = (s) => md.renderMarkdown(s);

  test("renders the supported blocks", () => {
    assert.equal(r("# T"), "<h1>T</h1>");
    assert.equal(r("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
    assert.equal(r("1. a\n2. b"), "<ol><li>a</li><li>b</li></ol>");
    assert.equal(r("> q"), "<blockquote>q</blockquote>");
    assert.equal(r("a\nb"), "<p>a<br>b</p>");
    assert.equal(r("**b** *i* `c`"), "<p><strong>b</strong> <em>i</em> <code>c</code></p>");
  });

  test("blank lines separate paragraphs", () => {
    assert.equal(r("a\n\nb"), "<p>a</p><p>b</p>");
  });

  test("fenced code is literal: no inline transforms, language class kept", () => {
    assert.equal(r("```js\n**x** <b>\n```"), '<pre><code class="language-js">**x** &lt;b&gt;</code></pre>');
  });

  test("unterminated fence does not throw and still escapes", () => {
    assert.equal(r("```\n<b>"), "<pre><code>&lt;b&gt;</code></pre>");
  });

  describe("XSS", () => {
    const hostile = [
      "<script>alert(1)</script>",
      '<img src=x onerror="alert(1)">',
      "# <svg onload=alert(1)>",
      "> <iframe src=javascript:alert(1)>",
      "- <a href=javascript:alert(1)>x</a>",
      "`<script>alert(1)</script>`",
      "```\n<script>alert(1)</script>\n```",
      "**<script>alert(1)</script>**",
      "[<script>alert(1)</script>](https://a.com)",
    ];
    for (const src of hostile) {
      test(`no raw tags survive: ${JSON.stringify(src)}`, () => {
        const html = r(src);
        // Strip the tags this renderer is allowed to emit; anything left is raw user HTML.
        const stripped = html.replace(/<\/?(p|br|h[1-6]|ul|ol|li|blockquote|pre|code|strong|em)(\s+class="language-[\w-]+")?>/g, "")
          .replace(/<a href="[^"]*" target="_blank" rel="noopener noreferrer">|<\/a>/g, "");
        assert.doesNotMatch(stripped, /</, html);
      });
    }

    test("javascript:, data: and vbscript: links are not linkified", () => {
      for (const url of ["javascript:alert(1)", "data:text/html,x", "vbscript:x", "JaVaScRiPt:alert(1)"]) {
        assert.doesNotMatch(r(`[x](${url})`), /<a /, url);
      }
    });

    test("http(s) and root-relative links are linkified with noopener", () => {
      assert.match(r("[x](https://a.com/p)"), /<a href="https:\/\/a\.com\/p" target="_blank" rel="noopener noreferrer">x<\/a>/);
      assert.match(r("[x](/post/1)"), /<a href="\/post\/1"/);
    });

    test("a double quote in a URL cannot break out of the href attribute", () => {
      const html = r('[x](https://a.com/"onmouseover="alert(1))');
      const href = /<a href="([^"]*)"/.exec(html);
      assert.ok(href, html);
      assert.doesNotMatch(html, /" onmouseover=/);
      assert.match(href[1], /%22/);
    });
  });
});

describe("stripMarkdown", () => {
  test("removes markers but keeps text", () => {
    assert.equal(md.stripMarkdown("# Title\n> quote\n- item\n1. one\n**b** [t](u) ![i](p)"), "Title\nquote\nitem\none\nb t ");
  });
  test("handles empty input", () => {
    assert.equal(md.stripMarkdown(undefined), "");
  });
});

describe("postPublishState", () => {
  const future = new Date(Date.now() + 864e5).toISOString();
  const past = new Date(Date.now() - 864e5).toISOString();
  test("draft wins over everything", () => {
    assert.equal(utils.postPublishState({ status: "draft", publishAt: past }), "draft");
  });
  test("future publishAt is scheduled", () => {
    assert.equal(utils.postPublishState({ status: "published", publishAt: future }), "scheduled");
  });
  test("past publishAt, null publishAt and legacy (no status) are published", () => {
    assert.equal(utils.postPublishState({ status: "published", publishAt: past }), "published");
    assert.equal(utils.postPublishState({ publishAt: null }), "published");
    assert.equal(utils.postPublishState({}), "published");
  });
});

describe("small helpers", () => {
  test("readingTime rounds at 200 wpm with a 1 minute floor", () => {
    assert.equal(utils.readingTime(""), "1 min read");
    assert.equal(utils.readingTime("word ".repeat(200)), "1 min read");
    assert.equal(utils.readingTime("word ".repeat(1000)), "5 min read");
  });
  test("toLocalDatetimeValue formats a local datetime-local value", () => {
    const d = new Date(2026, 0, 5, 7, 9);
    assert.equal(utils.toLocalDatetimeValue(d.toISOString()), "2026-01-05T07:09");
  });
  test("genId is prefixed and unique", () => {
    const a = utils.genId("media"), b = utils.genId("media");
    assert.match(a, /^media_\d+_[a-z0-9]+$/);
    assert.notEqual(a, b);
  });
  test("mediaTypeHtml: full vs thumb vs preview, and src is escaped", () => {
    assert.match(utils.mediaTypeHtml("image/png", "/x.png", "thumb"), /class="post-thumb"/);
    assert.match(utils.mediaTypeHtml("audio/mp3", "/a", "full"), /<audio controls/);
    assert.match(utils.mediaTypeHtml("audio/mp3", "/a", "thumb"), /media-type-icon/);
    assert.match(utils.mediaTypeHtml("video/mp4", "/v", "full"), /<video controls/);
    assert.equal(utils.mediaTypeHtml("application/pdf", "/p", "full"), "");
    assert.equal(utils.mediaTypeHtml("", "/p", "full"), "");
    assert.doesNotMatch(utils.mediaTypeHtml("image/png", "<x>", "full"), /<x>/);
  });
});

describe("clockTime", () => {
  test("formats m:ss below an hour", () => {
    assert.equal(utils.clockTime(0), "0:00");
    assert.equal(utils.clockTime(9), "0:09");
    assert.equal(utils.clockTime(61), "1:01");
    assert.equal(utils.clockTime(161.7), "2:41"); // fractional seconds floor
    assert.equal(utils.clockTime(3599), "59:59");
  });
  test("formats h:mm:ss from an hour up", () => {
    assert.equal(utils.clockTime(3600), "1:00:00");
    assert.equal(utils.clockTime(3661), "1:01:01");
    assert.equal(utils.clockTime(7325), "2:02:05");
  });
  test("numeric strings are accepted", () => {
    assert.equal(utils.clockTime("90"), "1:30");
  });
  test("missing, unknown and negative durations read as --:--", () => {
    for (const v of [undefined, null, "", NaN, Infinity, -Infinity, -1, "abc"]) {
      assert.equal(utils.clockTime(v), "--:--", String(v));
    }
  });
});


describe("board params", () => {
  const cats = ["note", "poem"];
  test("parses q, category and tag", () => {
    assert.deepEqual(params.parseBoardParams("#/?q=hi&category=poem&tag=x", cats), { q: "hi", category: "poem", tag: "x" });
  });
  test("unknown category is dropped; missing values default", () => {
    assert.deepEqual(params.parseBoardParams("#/?category=nope", cats), { q: "", category: null, tag: null });
    assert.deepEqual(params.parseBoardParams("#/", cats), { q: "", category: null, tag: null });
  });
  test("boardHash omits empty parts", () => {
    assert.equal(params.boardHash("", null, null), "#/");
    assert.equal(params.boardHash("a b", "note", "t"), "#/?category=note&tag=t&q=a+b");
  });
  test("postIdFromHash keeps clean ids as-is", () => {
    assert.equal(params.postIdFromHash("#/post/post_1785480704820_2kbjhk"), "post_1785480704820_2kbjhk");
  });
  test("postIdFromHash strips junk added by shared links", () => {
    const id = "post_1785480704820_2kbjhk";
    for (const h of [`#/post/${id}/`, `#/post/${id}//`, `#/post/${id}?ref=x`, `#/post/${id}/?ref=x`,
      `#/post/${id}%2F`, `#/post/${id}/extra`, `#/post/${id}%20`]) {
      assert.equal(params.postIdFromHash(h), id, h);
    }
  });
  test("postIdFromHash survives a malformed escape", () => {
    assert.equal(params.postIdFromHash("#/post/post_1_abcd%E0"), "post_1_abcd%E0");
  });
  test("boardHash and parseBoardParams round-trip", () => {
    const h = params.boardHash("what & why?", "poem", "a/b");
    assert.deepEqual(params.parseBoardParams(h, cats), { q: "what & why?", category: "poem", tag: "a/b" });
  });
});

describe("groupByMonth", () => {
  // Months are 0-based: 8 = september.
  const p = (y, m, d, extra) => ({
    postId: `${y}-${m}-${d}`,
    createdAt: new Date(y, m, d).toISOString(),
    ...extra,
  });

  test("empty or missing input yields no groups", () => {
    assert.deepEqual(utils.groupByMonth([]), []);
    assert.deepEqual(utils.groupByMonth(undefined), []);
    assert.deepEqual(utils.groupByMonth(null), []);
  });

  test("groups posts under lowercase month labels in first-seen order", () => {
    const groups = utils.groupByMonth([
      p(2026, 8, 28, { postId: "a" }),
      p(2026, 8, 1, { postId: "b" }),
      p(2026, 7, 15, { postId: "c" }),
    ]);
    assert.deepEqual(
      groups.map((g) => g.month),
      ["september 2026", "august 2026"],
    );
    assert.deepEqual(
      groups[0].posts.map((x) => x.postId),
      ["a", "b"],
    );
    assert.deepEqual(
      groups[1].posts.map((x) => x.postId),
      ["c"],
    );
  });

  test("a load-more page from the same month joins the last heading", () => {
    const page1 = [p(2026, 8, 28, { postId: "p1a" }), p(2026, 8, 27, { postId: "p1b" })];
    const page2 = [p(2026, 8, 26, { postId: "p2a" }), p(2026, 7, 30, { postId: "p2b" })];
    const groups = utils.groupByMonth(page1.concat(page2));
    assert.equal(groups.length, 2, "no duplicate september heading");
    assert.deepEqual(groups[0].posts.map((x) => x.postId), ["p1a", "p1b", "p2a"]);
    assert.deepEqual(groups[1].posts.map((x) => x.postId), ["p2b"]);
  });

  test("same-month posts merge into one group even when not adjacent", () => {
    // Relevance-sorted search results aren't chronological; the heading still appears once.
    const groups = utils.groupByMonth([
      p(2026, 8, 20, { postId: "a" }),
      p(2026, 7, 10, { postId: "b" }),
      p(2026, 8, 5, { postId: "c" }),
    ]);
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].posts.map((x) => x.postId), ["a", "c"]);
  });

  test("year boundary produces distinct groups", () => {
    const groups = utils.groupByMonth([p(2026, 11, 31), p(2027, 0, 1)]);
    assert.deepEqual(
      groups.map((g) => g.month),
      ["december 2026", "january 2027"],
    );
  });

  test("posts without a usable createdAt are skipped", () => {
    const groups = utils.groupByMonth([
      { postId: "none" },
      { postId: "bad", createdAt: "not a date" },
      p(2026, 8, 28, { postId: "ok" }),
    ]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].posts.map((x) => x.postId), ["ok"]);
  });
});

describe("hexToRgb", () => {
  test("parses #rrggbb with or without # and surrounding space", () => {
    assert.deepEqual(utils.hexToRgb("#e9e2c8"), { r: 233, g: 226, b: 200 });
    assert.deepEqual(utils.hexToRgb(" 0d1220 "), { r: 13, g: 18, b: 32 });
  });
  test("anything else falls back to white", () => {
    for (const v of [undefined, "", "#fff", "rgb(1,2,3)"]) assert.deepEqual(utils.hexToRgb(v), { r: 255, g: 255, b: 255 });
  });
});

describe("moon phase", () => {
  const DAY = 864e5;
  const REF = Date.UTC(2000, 0, 6, 18, 14); // reference new moon
  // A date `frac` of the way through the cycle that starts `cycles` months after
  // REF. (moon is loaded in before(), so SYNODIC_DAYS is read lazily.)
  const at = (frac, cycles = 0) => new Date(REF + (cycles + frac) * moon.SYNODIC_DAYS * DAY);
  const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

  test("reference new moon: phase 0, nothing lit", () => {
    const i = moon.moonInfo(new Date(REF));
    near(i.phase, 0);
    near(i.age, 0);
    near(i.lit, 0);
    assert.equal(i.name, "new moon");
  });

  test("quarters and full moon: lit percentage", () => {
    near(moon.moonInfo(at(0.25, 100)).lit, 0.5);
    near(moon.moonInfo(at(0.5, 100)).lit, 1);
    near(moon.moonInfo(at(0.75, 100)).lit, 0.5);
    assert.equal(moon.moonLabel(moon.moonInfo(at(0.5, 100))), "moon · full moon · 100% lit");
  });

  test("each of the 8 buckets is centred on its phase", () => {
    moon.PHASE_NAMES.forEach((name, k) => {
      assert.equal(moon.moonInfo(at(k / 8, 50)).name, name, `centre of ${name}`);
      assert.equal(moon.moonInfo(at(k / 8 + 0.06, 50)).name, name, `just after ${name}`);
      // Just before the centre of bucket k is still bucket k (k = 0 wraps from the
      // end of the previous cycle).
      assert.equal(moon.moonInfo(at(k / 8 - 0.06, 50)).name, name, `just before ${name}`);
    });
  });

  test("bucket boundaries fall at odd sixteenths", () => {
    assert.equal(moon.moonInfo(at(1 / 16 - 0.001, 10)).name, "new moon");
    assert.equal(moon.moonInfo(at(1 / 16 + 0.001, 10)).name, "waxing crescent");
    assert.equal(moon.moonInfo(at(15 / 16 - 0.001, 10)).name, "waning crescent");
    assert.equal(moon.moonInfo(at(15 / 16 + 0.001, 10)).name, "new moon");
  });

  test("waxing gibbous label rounds the lit percentage", () => {
    // phase 0.345 → lit = (1 − cos 2π·0.345)/2 ≈ 0.781 (the handoff's example HUD)
    const i = moon.moonInfo(at(0.345, 300));
    assert.equal(i.name, "waxing gibbous");
    assert.equal(moon.moonLabel(i), "moon · waxing gibbous · 78% lit");
  });

  test("dates before the reference still give a phase in [0, 1)", () => {
    const i = moon.moonInfo(at(0.5, -40));
    near(i.phase, 0.5);
    assert.equal(i.name, "full moon");
    for (const d of [new Date(0), new Date(1969, 6, 20), new Date(REF - 1)]) {
      const { phase, lit } = moon.moonInfo(d);
      assert.ok(phase >= 0 && phase < 1, `phase ${phase}`);
      assert.ok(lit >= 0 && lit <= 1, `lit ${lit}`);
    }
  });

  test("a known full moon: 2024-09-18 02:34 UTC", () => {
    const i = moon.moonInfo(new Date(Date.UTC(2024, 8, 18, 2, 34)));
    assert.equal(i.name, "full moon");
    assert.ok(i.lit > 0.99, `lit ${i.lit}`);
  });

  test("moonPosition arcs from left at 18:00 through the top at midnight", () => {
    const W = 1000, H = 800;
    const dusk = moon.moonPosition(new Date(2026, 9, 3, 18, 0), W, H);
    near(dusk.x, 120);
    near(dusk.y, 240);
    const midnight = moon.moonPosition(new Date(2026, 9, 4, 0, 0), W, H);
    near(midnight.f, 0.5);
    near(midnight.x, 500);
    near(midnight.y, 800 * 0.14);
    const late = moon.moonPosition(new Date(2026, 9, 4, 5, 30), W, H);
    assert.ok(late.x > midnight.x && late.y > midnight.y, "past the peak, heading down-right");
  });

  test("moonPosition radius is bigger on narrow screens", () => {
    const d = new Date(2026, 9, 3, 22, 0);
    near(moon.moonPosition(d, 1200, 800).R, 800 * 0.055);
    near(moon.moonPosition(d, 390, 844).R, 390 * 0.075);
  });
});

describe("excerpt", () => {
  test("short text is returned whole, whitespace collapsed", () => {
    assert.equal(utils.excerpt("  a\n\nb  c ", 180), "a b c");
  });
  test("long text is cut at a word boundary with an ellipsis", () => {
    const out = utils.excerpt("alpha beta gamma delta epsilon", 14);
    assert.equal(out, "alpha beta…");
    assert.ok(out.length <= 15);
  });
  test("trailing punctuation is dropped before the ellipsis", () => {
    assert.equal(utils.excerpt("one, two, three four", 9), "one, two…");
  });
  test("a single long word is hard-cut", () => {
    assert.equal(utils.excerpt("x".repeat(20), 5), "xxxxx…");
  });
  test("handles empty input", () => {
    assert.equal(utils.excerpt(undefined), "");
  });
});

describe("apiErrorMessage", () => {
  test("prefers the server's JSON error", () => {
    assert.equal(utils.apiErrorMessage(400, { error: "title is required" }), "title is required");
  });
  test("falls back by status for non-JSON bodies", () => {
    assert.equal(utils.apiErrorMessage(413, null), "upload too large");
    assert.equal(utils.apiErrorMessage(404, null), "not found");
    assert.equal(utils.apiErrorMessage(502, null), "request failed (502)");
  });
});
