import { escHtml } from "./utils.js";

// Strip markdown markers for clean plain-text excerpts.
export function stripMarkdown(s) {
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

export function renderMarkdown(src) {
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
