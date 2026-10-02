// === Storage namespace migration (exxk_* → sanctum_*) ===
// One-time and idempotent; runs before any key is read. Do not remove as part
// of unrelated work — dropping it resets returning readers' theme, sun mode,
// and reaction flags, and signs out live admin sessions.
(function migrateStorageKeys() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (const key of Object.keys(store)) {
        if (!key.startsWith("exxk_")) continue;
        const next = "sanctum_" + key.slice(5);
        if (store.getItem(next) === null)
          store.setItem(next, store.getItem(key));
        store.removeItem(key);
      }
    } catch (e) {
      /* storage unavailable */
    }
  }
})();

// === State ===
const state = {
  category: null,
  q: "",
  tag: null,
  posts: [],
  hasMore: false,
  nextCursor: null,
  loadingMore: false,
  editingId: null,
  pendingMedia: [],
};
let adminToken = sessionStorage.getItem("sanctum_admin_token") || null;

// === Session Timeout (30 min inactivity) ===
const SESSION_MS = 30 * 60 * 1000;
let sessionTimer = null;
function resetSessionTimer() {
  clearTimeout(sessionTimer);
  if (adminToken)
    sessionTimer = setTimeout(() => {
      adminToken = null;
      sessionStorage.removeItem("sanctum_admin_token");
      location.hash = "#/";
    }, SESSION_MS);
}
document.addEventListener("click", resetSessionTimer);
document.addEventListener("keydown", resetSessionTimer);

// === Theme ===
(function initTheme() {
  const saved = localStorage.getItem("sanctum_theme");
  if (saved) document.documentElement.setAttribute("data-theme", saved);
})();

function toggleTheme() {
  if (sunOn) {
    sun.stop();
    sunOn = false;
    localStorage.removeItem("sanctum_sun");
    setSunButtons();
  }
  const next =
    document.documentElement.getAttribute("data-theme") === "dark"
      ? "light"
      : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("sanctum_theme", next);
  drizzle.setTheme(next);
}

// === Utils ===
function escHtml(s) {
  const d = document.createElement("div");
  d.textContent = s || "";
  return d.innerHTML;
}

const formatDate = (ts) =>
  new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const formatDateTime = (ts) =>
  new Date(ts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
// Derived publishing state. A post is a draft, scheduled (published with a future
// publishAt), or published. Missing status (legacy posts) reads as published.
function postPublishState(p) {
  if (p.status === "draft") return "draft";
  if (p.publishAt && new Date(p.publishAt) > new Date())
    return "scheduled";
  return "published";
}
function toLocalDatetimeValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const genId = (prefix) =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function readingTime(text) {
  const words = (text || "").trim().split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}

// Strip markdown markers for clean plain-text excerpts.
function stripMarkdown(s) {
  return (s || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/[*_`#>]/g, "");
}

// Markdown → HTML. XSS-safe: escape first, then apply a small whitelist of
// transforms to the already-escaped text so no raw user HTML can survive.
function mdInline(s) {
  s = s.replace(/`([^`]+)`/g, (m, c) => `<code>${c}</code>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => {
    if (!/^(https?:\/\/|\/)/.test(url)) return m;
    return `<a href="${url.replace(/"/g, "%22")}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  });
  return s;
}

function renderMarkdown(src) {
  const lines = escHtml(src).split("\n");
  const isList = (l) => /^\s*[-*+]\s+/.test(l);
  const isOrdered = (l) => /^\s*\d+\.\s+/.test(l);
  const isQuote = (l) => /^\s{0,3}&gt;\s?/.test(l); // '>' is already escaped at this point
  const isHeading = (l) => /^\s{0,3}#{1,6}\s+/.test(l);
  const isFence = (l) => /^\s{0,3}```/.test(l);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // Fenced code block: capture lines verbatim until the closing fence. Content
    // is already escaped and gets NO inline transforms, so code stays literal.
    const fence = line.match(/^\s{0,3}```([\w-]*)\s*$/);
    if (fence) {
      const buf = [];
      i++; // skip opening fence
      while (i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      const cls = fence[1] ? ` class="language-${fence[1]}"` : "";
      blocks.push(`<pre><code${cls}>${buf.join("\n")}</code></pre>`);
      continue;
    }
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (h) {
      blocks.push(
        `<h${h[1].length}>${mdInline(h[2].trim())}</h${h[1].length}>`,
      );
      i++;
      continue;
    }
    if (isQuote(line)) {
      const buf = [];
      while (i < lines.length && isQuote(lines[i])) {
        buf.push(lines[i].replace(/^\s{0,3}&gt;\s?/, ""));
        i++;
      }
      blocks.push(
        `<blockquote>${mdInline(buf.join("<br>"))}</blockquote>`,
      );
      continue;
    }
    if (isList(line)) {
      const buf = [];
      while (i < lines.length && isList(lines[i])) {
        buf.push(
          `<li>${mdInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`,
        );
        i++;
      }
      blocks.push(`<ul>${buf.join("")}</ul>`);
      continue;
    }
    if (isOrdered(line)) {
      const buf = [];
      while (i < lines.length && isOrdered(lines[i])) {
        buf.push(
          `<li>${mdInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`,
        );
        i++;
      }
      blocks.push(`<ol>${buf.join("")}</ol>`);
      continue;
    }
    const buf = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isHeading(lines[i]) &&
      !isQuote(lines[i]) &&
      !isList(lines[i]) &&
      !isOrdered(lines[i]) &&
      !isFence(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    blocks.push(`<p>${mdInline(buf.join("<br>"))}</p>`);
  }
  return blocks.join("");
}

function mediaTypeHtml(type, src, context) {
  if (!type) return "";
  const full = context === "full";
  if (type.startsWith("image/"))
    return `<img src="${escHtml(src)}" alt=""${context === "thumb" ? ' class="post-thumb" loading="lazy"' : ""} />`;
  if (type.startsWith("audio/"))
    return full
      ? `<audio controls src="${escHtml(src)}"></audio>`
      : `<div class="media-type-icon">♪</div>`;
  if (type.startsWith("video/"))
    return full
      ? `<video controls preload="metadata" src="${escHtml(src)}"></video>`
      : `<div class="media-type-icon">▶</div>`;
  return "";
}

// === API ===
async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (adminToken) opts.headers["Authorization"] = `Bearer ${adminToken}`;
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "request failed");
  return data;
}

async function reactPost(postId, type, btn) {
  if (btn.classList.contains("reacted") || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add("reacted");
  const countEl = btn.querySelector(".react-count");
  const prev = parseInt(countEl.textContent, 10) || 0;
  countEl.textContent = String(prev + 1);
  try {
    const data = await api("POST", `/posts/${postId}/react`, { type });
    countEl.textContent = String(
      (data.reactions && data.reactions[type]) || prev + 1,
    );
    localStorage.setItem(`sanctum_react_${postId}_${type}`, "1");
  } catch (err) {
    console.error("react:", err);
    countEl.textContent = String(prev);
    btn.disabled = false;
    btn.classList.remove("reacted");
  }
}

// === Router ===
// The board's filter state lives in the URL hash (#/?q=…&category=…) so a search
// or category view is shareable and bookmarkable. These two helpers translate
// between the hash and { q, category }.
function parseBoardParams(hash) {
  const qi = hash.indexOf("?");
  const sp = new URLSearchParams(qi >= 0 ? hash.slice(qi + 1) : "");
  const category = sp.get("category");
  return {
    q: sp.get("q") || "",
    category: category && CATEGORIES.includes(category) ? category : null,
    tag: sp.get("tag") || null,
  };
}
function boardHash(q, category, tag) {
  const sp = new URLSearchParams();
  if (category) sp.set("category", category);
  if (tag) sp.set("tag", tag);
  if (q) sp.set("q", q);
  const s = sp.toString();
  return s ? `#/?${s}` : "#/";
}

function route() {
  const hash = location.hash || "#/";
  const views = ["board-view", "post-view", "admin-view"];
  views.forEach((v) =>
    document.getElementById(v).classList.add("hidden"),
  );

  if (hash.startsWith("#/post/")) {
    document.getElementById("post-view").classList.remove("hidden");
    loadPost(hash.slice(7));
  } else if (hash.startsWith("#/admin")) {
    document.getElementById("admin-view").classList.remove("hidden");
    if (adminToken) {
      showAdminPanel();
    } else {
      document.getElementById("admin-login").classList.remove("hidden");
      document.getElementById("admin-panel").classList.add("hidden");
    }
  } else {
    document.getElementById("board-view").classList.remove("hidden");
    // Returning from Stripe Checkout: verify the session, then scrub its id from
    // the URL (replaceState, so this doesn't re-enter the router).
    if (hash.startsWith("#/tip/thanks")) {
      const qi = hash.indexOf("?");
      const sid =
        (qi >= 0
          ? new URLSearchParams(hash.slice(qi + 1)).get("s")
          : null) || new URLSearchParams(location.search).get("s");
      history.replaceState(null, "", location.pathname + "#/");
      if (sid) tip.handleReturn(sid);
    }
    const { q, category, tag } = parseBoardParams(hash);
    state.category = category;
    state.q = q;
    state.tag = tag;
    const input = document.getElementById("search-input");
    if (input.value !== q) input.value = q; // don't disrupt the caret while typing
    loadBoard();
  }
}

// === Board ===
// Server-injected via the #sanctum-config JSON block (see serveIndex in server.js).
const CONFIG = JSON.parse(document.getElementById("sanctum-config").textContent);
const CATEGORIES = CONFIG.categories;
const REACTIONS = CONFIG.reactions;
// False when STRIPE_SECRET_KEY is unset, so the tip pill stays hidden.
const TIPS_ENABLED = CONFIG.tipsEnabled;

function renderCategoryNav() {
  const nav = document.getElementById("cat-nav");
  const pills = [
    `<button class="cat-pill${!state.category ? " active" : ""}" data-cat="">all</button>`,
  ];
  CATEGORIES.forEach((c) => {
    pills.push(
      `<button class="cat-pill${state.category === c ? " active" : ""}" data-cat="${escHtml(c)}">${escHtml(c)}</button>`,
    );
  });
  nav.innerHTML = pills.join("");
}

function filterCat(cat) {
  location.hash = boardHash(state.q, cat, state.tag);
}
function filterTag(tag) {
  location.hash = boardHash(state.q, state.category, tag);
}

// Reset to the first page (category/search change, initial load).
async function loadBoard() {
  return fetchPosts(false);
}

// append=false replaces the list; append=true pulls the next page via the cursor.
async function fetchPosts(append) {
  if (append && (state.loadingMore || !state.hasMore)) return;
  const errEl = document.getElementById("board-error");
  errEl.classList.add("hidden");
  state.loadingMore = true;
  try {
    const params = new URLSearchParams();
    if (state.category) params.set("category", state.category);
    if (state.tag) params.set("tag", state.tag);
    if (state.q) params.set("q", state.q);
    if (append && state.nextCursor)
      params.set("before", state.nextCursor);
    const qs = params.toString() ? `?${params}` : "";
    const data = await api("GET", `/posts${qs}`);
    const fresh = data.posts || [];
    state.posts = append ? state.posts.concat(fresh) : fresh;
    state.hasMore = !!data.hasMore;
    state.nextCursor = data.nextCursor || null;
  } catch (err) {
    console.error("loadBoard:", err);
    if (!append) {
      state.posts = [];
      state.hasMore = false;
      state.nextCursor = null;
    }
    errEl.textContent = "could not load posts";
    errEl.classList.remove("hidden");
  } finally {
    state.loadingMore = false;
  }
  renderCategoryNav();
  renderPostList();
}

function renderPostList() {
  const el = document.getElementById("post-list");
  const posts = state.posts;
  const filterBar = state.tag
    ? `<div class="filter-bar">tagged <strong>#${escHtml(state.tag)}</strong> <a class="filter-clear" href="${boardHash(state.q, state.category, null)}">✕ clear</a></div>`
    : "";
  if (!posts.length) {
    el.innerHTML =
      filterBar +
      `<div class="empty-msg">${state.q || state.tag ? "no matches" : "nothing here yet"}</div>`;
    return;
  }
  const cards = posts
    .map((p) => {
      const excerpt = stripMarkdown(p.content || "")
        .slice(0, 180)
        .replace(/\n/g, " ");
      const thumb = p.mediaThumbnail
        ? mediaTypeHtml(
            p.mediaThumbnail.type,
            p.mediaThumbnail.url,
            "thumb",
          )
        : "";
      const tagsHtml =
        p.tags && p.tags.length
          ? `<div class="card-tags">${p.tags
              .slice(0, 4)
              .map((t) => `<span class="tag-chip">#${escHtml(t)}</span>`)
              .join("")}</div>`
          : "";
      return `<a class="post-card" href="#/post/${escHtml(p.postId)}">
    <div class="post-meta">
      <span class="cat-badge">${escHtml(p.category)}</span>
      <span>${formatDate(p.createdAt)}</span>
    </div>
    <div class="post-title">${escHtml(p.title)}</div>
    <div class="post-excerpt">${escHtml(excerpt)}</div>
    ${tagsHtml}
    ${thumb}
  </a>`;
    })
    .join("");
  const more = state.hasMore
    ? `<button id="load-more" class="btn load-more-btn" type="button">${state.loadingMore ? "loading…" : "load more"}</button>`
    : "";
  el.innerHTML = filterBar + cards + more;
  const lm = document.getElementById("load-more");
  if (lm) lm.addEventListener("click", () => fetchPosts(true));
}

// === Single Post ===
async function loadPost(id) {
  const el = document.getElementById("post-content");
  try {
    const data = await api("GET", `/posts/${id}`);
    const p = data.post;
    let mediaHtml = "";
    if (p.media && p.media.length) {
      mediaHtml = `<div class="post-media">${p.media.map((m) => mediaTypeHtml(m.type, m.url, "full")).join("")}</div>`;
    }
    const reactionsHtml = REACTIONS.map((r) => {
      const reacted =
        localStorage.getItem(`sanctum_react_${p.postId}_${r.key}`) ===
        "1";
      const count = (p.reactions && p.reactions[r.key]) || 0;
      return `<button type="button" class="react-btn${reacted ? " reacted" : ""}"
      data-type="${escHtml(r.key)}"${reacted ? " disabled" : ""}
      aria-label="${escHtml(r.label)}" title="${escHtml(r.label)}">
      <span class="react-icon">${escHtml(r.glyph)}</span>
      <span class="react-count">${escHtml(String(count))}</span>
    </button>`;
    }).join("");
    const pubState = postPublishState(p);
    const banner =
      pubState === "draft"
        ? `<div class="preview-banner">draft — not publicly visible</div>`
        : pubState === "scheduled"
          ? `<div class="preview-banner">scheduled for ${escHtml(formatDateTime(p.publishAt))} — not yet public</div>`
          : "";
    const tagsHtml =
      p.tags && p.tags.length
        ? `<div class="post-tags">${p.tags.map((t) => `<a class="tag-chip" href="#/?tag=${encodeURIComponent(t)}">#${escHtml(t)}</a>`).join("")}</div>`
        : "";
    el.innerHTML = `
    ${banner}
    <div class="post-full-meta">
      <span>${escHtml(p.category)}</span>
      <span>${formatDate(p.createdAt)}</span>
      <span>${escHtml(readingTime(p.content))}</span>
      <span>${escHtml(String(p.viewCount || 0))} ${p.viewCount === 1 ? "view" : "views"}</span>
      ${p.updatedAt && p.updatedAt !== p.createdAt ? `<span>(edited)</span>` : ""}
    </div>
    <h1 class="post-full-title">${escHtml(p.title)}</h1>
    <div class="post-full-content">${renderMarkdown(p.content)}</div>
    ${mediaHtml}
    ${tagsHtml}
    <div class="react-row">${reactionsHtml}</div>
  `;
    el.querySelector(".react-row").addEventListener("click", (ev) => {
      const btn = ev.target.closest(".react-btn");
      if (btn && !btn.classList.contains("reacted"))
        reactPost(p.postId, btn.dataset.type, btn);
    });
  } catch {
    el.innerHTML = `<div class="empty-msg">post not found</div>`;
  }
}

// === Admin Auth ===
async function adminAuth(e) {
  e.preventDefault();
  const input = document.getElementById("admin-token-input");
  const errEl = document.getElementById("admin-login-error");
  errEl.classList.add("hidden");
  const token = input.value.trim();
  if (!token) return false;
  adminToken = token;
  try {
    await api("GET", "/auth/check");
    sessionStorage.setItem("sanctum_admin_token", token);
    resetSessionTimer();
    showAdminPanel();
  } catch {
    adminToken = null;
    sessionStorage.removeItem("sanctum_admin_token");
    errEl.textContent = "invalid token";
    errEl.classList.remove("hidden");
  }
  return false;
}

function adminLogout() {
  clearTimeout(sessionTimer);
  adminToken = null;
  sessionStorage.removeItem("sanctum_admin_token");
  location.hash = "#/";
}

async function showAdminPanel() {
  document.getElementById("admin-login").classList.add("hidden");
  document.getElementById("admin-panel").classList.remove("hidden");
  hideCompose();
  await loadAdminPosts();
}

async function loadAdminPosts() {
  try {
    const data = await api("GET", "/posts?status=all");
    renderAdminPosts(data.posts || []);
  } catch (err) {
    console.error("loadAdminPosts:", err);
    renderAdminPosts([]);
  }
}

function renderAdminPosts(posts) {
  const el = document.getElementById("admin-post-list");
  if (!posts.length) {
    el.innerHTML = `<div class="empty-msg" style="padding:40px 0">no posts yet</div>`;
    return;
  }
  el.innerHTML = posts
    .map((p) => {
      const st = postPublishState(p);
      const badge =
        st === "draft"
          ? `<span class="status-badge status-draft">draft</span>`
          : st === "scheduled"
            ? `<span class="status-badge status-scheduled">scheduled · ${escHtml(formatDateTime(p.publishAt))}</span>`
            : "";
      return `
  <div class="admin-post-item">
    <div class="admin-post-info">
      <h3>${escHtml(p.title)}</h3>
      <span>${escHtml(p.category)} · ${formatDate(p.createdAt)}${badge ? " · " : ""}${badge}</span>
    </div>
    <div class="admin-post-actions">
      <button class="btn btn-sm" data-action="edit" data-postid="${escHtml(p.postId)}">edit</button>
      <button class="btn btn-sm btn-danger" data-action="delete" data-postid="${escHtml(p.postId)}">delete</button>
    </div>
  </div>
`;
    })
    .join("");
}

// === Compose ===
function showCompose(post) {
  state.editingId = post ? post.postId : null;
  // Legacy items have no fileId and carry inline base64 in `url`; re-send it as `data`.
  state.pendingMedia =
    post && post.media
      ? post.media.map((m) =>
          !m.fileId &&
          typeof m.url === "string" &&
          m.url.startsWith("data:")
            ? { id: m.id, type: m.type, data: m.url }
            : m,
        )
      : [];
  document.getElementById("compose-title").textContent = post
    ? "edit post"
    : "new post";
  document.getElementById("compose-post-title").value = post
    ? post.title
    : "";
  document.getElementById("compose-category").value = post
    ? post.category
    : "note";
  document.getElementById("compose-tags").value =
    post && post.tags ? post.tags.join(", ") : "";
  document.getElementById("compose-content").value = post
    ? post.content
    : "";
  const statusSel = document.getElementById("compose-status");
  const pubAtInput = document.getElementById("compose-publish-at");
  const st = post ? postPublishState(post) : "published";
  statusSel.value =
    st === "draft" ? "draft" : st === "scheduled" ? "schedule" : "now";
  pubAtInput.value =
    st === "scheduled" ? toLocalDatetimeValue(post.publishAt) : "";
  pubAtInput.classList.toggle("hidden", statusSel.value !== "schedule");
  document
    .getElementById("compose-delete-btn")
    .classList.toggle("hidden", !post);
  document.getElementById("compose-error").classList.add("hidden");
  renderMediaPreview();
  document.getElementById("compose-section").classList.remove("hidden");
  document.getElementById("compose-post-title").focus();
}

function hideCompose() {
  state.editingId = null;
  state.pendingMedia = [];
  document.getElementById("compose-section").classList.add("hidden");
}

async function editPost(postId) {
  try {
    const data = await api("GET", `/posts/${postId}`);
    showCompose(data.post);
  } catch (err) {
    alert("Failed to load post");
  }
}

function renderMediaPreview() {
  const el = document.getElementById("media-preview");
  if (!state.pendingMedia.length) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = state.pendingMedia
    .map(
      (m, i) =>
        `<div class="media-preview-item">${mediaTypeHtml(m.type, m.data || m.url, "preview")}<button class="media-remove" data-index="${i}">✕</button></div>`,
    )
    .join("");
}

function removeMedia(idx) {
  state.pendingMedia.splice(idx, 1);
  renderMediaPreview();
}

function handleMediaUpload(e) {
  const files = Array.from(e.target.files);
  files.forEach((file) => {
    if (file.size > 12 * 1024 * 1024)
      return alert(`${file.name} exceeds 12MB limit`);
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingMedia.push({
        id: genId("media"),
        type: file.type,
        data: reader.result,
      });
      renderMediaPreview();
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
}

async function savePost() {
  const title = document
    .getElementById("compose-post-title")
    .value.trim();
  const category = document.getElementById("compose-category").value;
  const content = document.getElementById("compose-content").value;
  const errEl = document.getElementById("compose-error");
  errEl.classList.add("hidden");

  if (!title) {
    errEl.textContent = "title is required";
    errEl.classList.remove("hidden");
    return;
  }
  if (!content) {
    errEl.textContent = "content is required";
    errEl.classList.remove("hidden");
    return;
  }

  let status = "published",
    publishAt = null;
  const sel = document.getElementById("compose-status").value;
  if (sel === "draft") {
    status = "draft";
  } else if (sel === "schedule") {
    const v = document.getElementById("compose-publish-at").value;
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) {
      errEl.textContent = "pick a valid publish date/time";
      errEl.classList.remove("hidden");
      return;
    }
    publishAt = d.toISOString();
  }

  const tags = document
    .getElementById("compose-tags")
    .value.split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const body = {
    title,
    category,
    content,
    status,
    publishAt,
    tags,
    media: state.pendingMedia.slice(0, 10),
  };

  try {
    if (state.editingId) {
      await api("PUT", `/posts/${state.editingId}`, body);
    } else {
      await api("POST", "/posts", body);
    }
    hideCompose();
    await loadAdminPosts();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  }
}

function confirmDeletePost(postId) {
  showConfirm("delete this post?", async () => {
    try {
      await api("DELETE", `/posts/${postId}`);
      hideCompose();
      await loadAdminPosts();
    } catch (err) {
      alert(err.message);
    }
  });
}

function deleteEditingPost() {
  if (state.editingId) confirmDeletePost(state.editingId);
}

// === Confirm Dialog ===
let confirmCallback = null;

function showConfirm(msg, onConfirm) {
  document.getElementById("confirm-msg").textContent = msg;
  confirmCallback = onConfirm;
  document.getElementById("confirm-yes").onclick = async () => {
    const cb = confirmCallback;
    closeConfirm();
    if (cb) await cb();
  };
  document.getElementById("confirm-overlay").classList.remove("hidden");
}

function closeConfirm() {
  document.getElementById("confirm-overlay").classList.add("hidden");
  confirmCallback = null;
}

// === Drizzle ===
// Ambient rain canvas. Mood/density/tint/splash/mist are driven by `settings`
// (overridable via localStorage "sanctum_drizzle" or the public set() API);
// colors come from CSS vars (--drizzle-tint / --drizzle-bg) per convention.
const drizzle = (function () {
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

// === Sun ===
// Ambient warm-sky canvas: a pixel sun positioned by the real local clock.
// Colours come from CSS vars (--sun-*) per convention. Toggled independently
// of the theme (see toggleSun); mutually exclusive with drizzle.
const sun = (function () {
  const canvas = document.getElementById("sun-canvas");
  const ctx = canvas.getContext("2d");
  const hud = document.getElementById("sun-hud");
  const hudDot = hud.querySelector(".dot");
  const hudLabel = hud.querySelector(".label");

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
      : { r: 255, g: 255, b: 255 };
  }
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
// drizzle rain, and restores the previous theme when switched off.
let sunOn = false;
function setSunButtons() {
  document
    .querySelectorAll("#btn-sun-board, #btn-sun-admin")
    .forEach((b) => {
      b.classList.toggle("is-active", sunOn);
      b.setAttribute("aria-pressed", String(sunOn));
    });
}
function toggleSun() {
  if (!sunOn) {
    const prev =
      document.documentElement.getAttribute("data-theme") || "dark";
    localStorage.setItem("sanctum_sun_prev", prev);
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
    document.documentElement.setAttribute("data-theme", prev);
    document.documentElement.removeAttribute("data-sun");
    localStorage.setItem("sanctum_theme", prev);
    sunOn = false;
    localStorage.removeItem("sanctum_sun");
    drizzle.setTheme(prev);
  }
  setSunButtons();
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
  document.documentElement.setAttribute("data-theme", "light");
  document.documentElement.setAttribute("data-sun", "1");
  drizzle.stop();
  sun.start();
  sunOn = true;
  setSunButtons();
}

// === Tip Jar ===
// A three-stage dialog for one-time reader tips. The charge happens on Stripe's
// hosted page, so stage 2 hands off and stage 3 renders on the way back — only
// after the server confirms the session was actually paid. By design this never
// nags: it opens from the pill alone, no amount is ever preselected, and ✕ / Esc /
// backdrop / "Maybe another day" all close it immediately with no second ask.
function isTipOpen() {
  return !document
    .getElementById("tip-overlay")
    .classList.contains("hidden");
}

const tip = (function () {
  const overlay = document.getElementById("tip-overlay");
  const sheet = document.getElementById("tip-sheet");
  const stages = {
    choose: document.getElementById("tip-stage-choose"),
    confirm: document.getElementById("tip-stage-confirm"),
    thanks: document.getElementById("tip-stage-thanks"),
  };
  const amountsEl = document.getElementById("tip-amounts");
  const tiers = Array.from(amountsEl.querySelectorAll("[data-amount]"));
  const continueBtn = document.getElementById("btn-tip-continue");
  const sendBtn = document.getElementById("btn-tip-send");
  const errEl = document.getElementById("tip-error");
  let stage = "choose";
  let amount = null; // starts null, always — nothing is preselected
  let busy = false;
  let lastFocus = null;

  function render() {
    Object.keys(stages).forEach((k) =>
      stages[k].classList.toggle("hidden", k !== stage),
    );
    tiers.forEach((b) => {
      const on = Number(b.dataset.amount) === amount;
      b.classList.toggle("is-selected", on);
      b.setAttribute("aria-checked", String(on));
      // Roving tabindex: the radiogroup is one tab stop, arrows move within it.
      b.tabIndex = on || (amount == null && b === tiers[0]) ? 0 : -1;
    });
    continueBtn.disabled = amount == null;
    continueBtn.textContent =
      amount == null ? "Choose an amount" : "Continue";
    document.getElementById("tip-sum-amount").textContent =
      amount == null ? "" : "$" + amount;
    sendBtn.disabled = busy;
    sendBtn.textContent = busy ? "Redirecting…" : "Continue to checkout";
  }

  function open(atStage, paidAmount) {
    stage = atStage || "choose";
    amount = paidAmount != null ? paidAmount : null;
    busy = false;
    errEl.classList.add("hidden");
    if (stage === "thanks") {
      document.getElementById("tip-thanks-line").textContent =
        amount == null
          ? "That goes straight to the journal."
          : `Your $${amount} goes to the journal directly — only the card processor takes its cut.`;
    }
    lastFocus = document.activeElement;
    overlay.classList.remove("hidden");
    render();
    sheet.focus();
  }

  function close() {
    overlay.classList.add("hidden");
    stage = "choose";
    amount = null;
    busy = false;
    errEl.classList.add("hidden");
    render();
    // Back to whatever opened this, or the pill itself — a programmatic open (the
    // Stripe return) leaves activeElement on <body>, which is nowhere to land.
    const back =
      lastFocus && lastFocus.isConnected && lastFocus.offsetParent
        ? lastFocus
        : document.getElementById("btn-tip");
    if (back && back.focus) back.focus();
    lastFocus = null;
  }

  function select(a) {
    amount = a;
    render();
  }
  function goConfirm() {
    if (amount != null) {
      stage = "confirm";
      render();
    }
  }
  function goChoose() {
    stage = "choose";
    render();
  } // amount retained

  async function submit() {
    if (busy || amount == null) return;
    busy = true;
    errEl.classList.add("hidden");
    render();
    try {
      const data = await api("POST", "/tip", { amount });
      // Only ever hand the reader off to Stripe. Parsed rather than prefix-matched
      // so a lookalike host (checkout.stripe.com.example) can't pass.
      const dest = new URL(data.url, location.origin);
      if (
        dest.protocol !== "https:" ||
        !/(^|\.)stripe\.com$/.test(dest.hostname)
      ) {
        throw new Error("unexpected checkout destination");
      }
      location.assign(dest.href);
    } catch (err) {
      busy = false;
      errEl.textContent =
        err.message || "couldn't reach checkout — try again";
      errEl.classList.remove("hidden");
      render();
    }
  }

  async function handleReturn(sessionId) {
    try {
      const data = await api(
        "GET",
        "/tip/" + encodeURIComponent(sessionId),
      );
      if (data.paid) open("thanks", data.amount);
    } catch (err) {
      console.error("tip verify:", err);
    }
  }

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener("keydown", (e) => {
    if (!isTipOpen()) return;
    if (e.key === "Escape") {
      close();
      return;
    }
    if (e.key === "Tab") {
      const f = Array.from(sheet.querySelectorAll("button")).filter(
        (el) =>
          !el.disabled && el.tabIndex >= 0 && el.offsetParent !== null,
      );
      if (!f.length) return;
      const first = f[0],
        last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (
      (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
      amountsEl.contains(document.activeElement)
    ) {
      e.preventDefault();
      const i = tiers.findIndex(
        (b) => Number(b.dataset.amount) === amount,
      );
      const step = e.key === "ArrowRight" ? 1 : -1;
      const n =
        i < 0
          ? step > 0
            ? 0
            : tiers.length - 1
          : (i + step + tiers.length) % tiers.length;
      select(Number(tiers[n].dataset.amount));
      tiers[n].focus();
    }
  });

  return {
    open,
    close,
    select,
    goConfirm,
    goChoose,
    submit,
    handleReturn,
  };
})();

// === Init ===
window.addEventListener("hashchange", route);
route();

// === Static element event listeners (replaces inline handlers) ===
document.addEventListener("click", (e) => {
  if (e.target.closest("#btn-theme-board, #btn-theme-admin"))
    toggleTheme();
});
document.addEventListener("click", (e) => {
  if (e.target.closest("#btn-sun-board, #btn-sun-admin")) toggleSun();
});
const catSelect = document.getElementById("compose-category");
CATEGORIES.forEach((c) => {
  const o = document.createElement("option");
  o.value = o.textContent = c;
  catSelect.appendChild(o);
});
catSelect.value = "note";
let searchTimer = null;
document.getElementById("search-input").addEventListener("input", (e) => {
  const val = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    location.hash = boardHash(val.trim(), state.category, state.tag);
  }, 250);
});
document.getElementById("btn-post-back").addEventListener("click", () => {
  location.hash = "#/";
});
document
  .getElementById("btn-admin-logout")
  .addEventListener("click", adminLogout);
document
  .getElementById("form-admin-login")
  .addEventListener("submit", adminAuth);
document
  .getElementById("btn-new-post")
  .addEventListener("click", () => showCompose());
document
  .getElementById("media-upload-area")
  .addEventListener("click", () =>
    document.getElementById("media-file-input").click(),
  );
document
  .getElementById("media-file-input")
  .addEventListener("change", handleMediaUpload);
document.getElementById("btn-save").addEventListener("click", savePost);
document
  .getElementById("compose-status")
  .addEventListener("change", (e) => {
    document
      .getElementById("compose-publish-at")
      .classList.toggle("hidden", e.target.value !== "schedule");
  });
document
  .getElementById("btn-cancel-compose")
  .addEventListener("click", hideCompose);
document
  .getElementById("compose-delete-btn")
  .addEventListener("click", deleteEditingPost);
document
  .getElementById("btn-confirm-cancel")
  .addEventListener("click", closeConfirm);
if (TIPS_ENABLED === true)
  document.getElementById("btn-tip").classList.remove("hidden");
document
  .getElementById("btn-tip")
  .addEventListener("click", () => tip.open());
document
  .getElementById("btn-tip-continue")
  .addEventListener("click", tip.goConfirm);
document
  .getElementById("btn-tip-change")
  .addEventListener("click", tip.goChoose);
document
  .getElementById("btn-tip-send")
  .addEventListener("click", tip.submit);
document.getElementById("tip-amounts").addEventListener("click", (e) => {
  const b = e.target.closest("[data-amount]");
  if (b) tip.select(Number(b.dataset.amount));
});
document
  .querySelectorAll("#btn-tip-close, #btn-tip-dismiss, #btn-tip-done")
  .forEach((b) => {
    b.addEventListener("click", tip.close);
  });

// === Event delegation for dynamically generated content ===
document.getElementById("cat-nav").addEventListener("click", (e) => {
  const pill = e.target.closest(".cat-pill");
  if (!pill) return;
  filterCat(pill.dataset.cat || null);
});
document
  .getElementById("admin-post-list")
  .addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const id = btn.dataset.postid;
    if (btn.dataset.action === "edit") editPost(id);
    else if (btn.dataset.action === "delete") confirmDeletePost(id);
  });
document
  .getElementById("media-preview")
  .addEventListener("click", (e) => {
    const btn = e.target.closest(".media-remove");
    if (!btn) return;
    removeMedia(parseInt(btn.dataset.index, 10));
  });
