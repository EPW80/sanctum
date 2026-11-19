// Unit tests for the pure frontend modules in public/js (no DOM, no server needed).
// The modules are ES modules, so they're loaded with dynamic import().
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (f) => import(pathToFileURL(path.join(__dirname, "..", "public", "js", f)));
let utils, md, params;
before(async () => {
  [utils, md, params] = await Promise.all([
    load("utils.js"),
    load("markdown.js"),
    load("board-params.js"),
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
    assert.deepEqual(params.parseBoardParams("#/archive?q=hi&category=poem&tag=x", cats), { q: "hi", category: "poem", tag: "x" });
  });
  test("unknown category is dropped; missing values default", () => {
    assert.deepEqual(params.parseBoardParams("#/archive?category=nope", cats), { q: "", category: null, tag: null });
    assert.deepEqual(params.parseBoardParams("#/archive", cats), { q: "", category: null, tag: null });
  });
  test("boardHash omits empty parts", () => {
    assert.equal(params.boardHash("", null, null), "#/archive");
    assert.equal(params.boardHash("a b", "note", "t"), "#/archive?category=note&tag=t&q=a+b");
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

test('catalog params preserve year selection and reject malformed years', () => {
  assert.deepEqual(params.parseCatalogParams('#/tracks?year=2025&sort=oldest'), {year:'2025',sort:'oldest'});
  assert.deepEqual(params.parseCatalogParams('#/tracks?year=9999&sort=bogus'), {year:null,sort:'newest'});
  assert.match(params.boardHash('rain', 'poem', null, '2025'), /year=2025/);
});

test('archive month groups use UTC at the year boundary', () => {
  const groups = utils.groupByMonth([{createdAt:'2026-01-01T00:00:00Z'}, {createdAt:'2025-12-31T23:59:59Z'}]);
  assert.deepEqual(groups.map((g) => g.month), ['january 2026','december 2025']);
});

test('90 day chart buckets conserve totals and the exact final day', async () => {
  const {chartDays} = await load('stats-data.js');
  const daily = Array.from({length:90}, (_,i) => ({date:String(i),pageviews:i}));
  const bars = chartDays(daily);
  assert.equal(bars.length,45); assert.equal(bars.at(-1).endDate,'89');
  assert.equal(bars.reduce((n,d) => n+d.pageviews,0), daily.reduce((n,d) => n+d.pageviews,0));
  assert.equal(chartDays(daily.slice(0,7)).length,7);
});
