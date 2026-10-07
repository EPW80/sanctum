const crypto = require("node:crypto");

function draftFields(draft) {
  return { title: String(draft.title || "").trim(), category: draft.category || "note",
    content: draft.content || "", tags: [...new Set((draft.tags || []).map((t) => t.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))] };
}
function fingerprint(draft) {
  return crypto.createHash("sha256").update(JSON.stringify(draftFields(draft))).digest("hex");
}
function evaluateDraft(draft, sources, categories, searched = true) {
  const issues = [];
  if (!draft || typeof draft !== "object") return { passed: false, issues: ["Draft must be an object."] };
  if (typeof draft.title !== "string" || !draft.title.trim() || draft.title.length > 200) issues.push("Title must contain 1–200 characters.");
  if (typeof draft.content !== "string" || !draft.content.trim() || draft.content.length > 50000) issues.push("Content must contain 1–50000 characters.");
  if (!categories.includes(draft.category)) issues.push("Choose a valid category.");
  if (!Array.isArray(draft.tags) || draft.tags.length > 10 || draft.tags.some((t) => typeof t !== "string" || !t.trim() || t.length > 30)) issues.push("Use at most ten tags of 1–30 characters.");
  if (!searched) issues.push("The agent must search the archive before drafting.");
  if (!Array.isArray(draft.citations) || draft.citations.length > 8) issues.push("Citations must be an array of at most eight sources.");
  else for (const citation of draft.citations) {
    const source = sources.find((s) => s.chunkId === citation?.chunkId);
    if (!source || typeof citation.quote !== "string" || citation.quote.length < 12 || !source.text.includes(citation.quote)) issues.push("Every citation must quote a retrieved passage exactly (at least 12 characters).");
  }
  if (sources.length && !draft.citations?.length) issues.push("Cite at least one retrieved passage used for tone or facts.");
  const content = typeof draft.content === "string" ? draft.content : "";
  const links = [...content.matchAll(/#\/post\/([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  if (links.some((id) => !sources.some((s) => s.postId === id))) issues.push("Post links must point to retrieved sources.");
  return { passed: !issues.length, issues };
}
module.exports = { draftFields, fingerprint, evaluateDraft };
