import { api } from "./api.js";
import { AI_ENABLED } from "./config.js";
import { getToken } from "./auth.js";
import { showConfirm } from "./confirm.js";

const $ = (id) => document.getElementById(id);
let runId = null, version = 0, busy = false, onDraft = () => {};
const fields = ["compose-post-title", "compose-category", "compose-content", "compose-tags"];
export const assistantRunId = () => runId;
function draft() {
  return { title: $(fields[0]).value.trim(), category: $(fields[1]).value, content: $(fields[2]).value,
    tags: $(fields[3]).value.split(",").map((t) => t.trim().replace(/^#+/, "").trim()).filter(Boolean) };
}
function buttons() {
  $("ai-generate").disabled = busy || !AI_ENABLED;
  $("ai-evaluate").disabled = busy || !runId || !AI_ENABLED;
  $("ai-history").disabled = busy;
}
export function resetAssistant(id = null) {
  version++; runId = id; busy = false;
  $("compose-ai").classList.toggle("hidden", !AI_ENABLED && !id);
  $("compose-ai").open = AI_ENABLED || !!id;
  $("ai-status").textContent = id ? "AI-assisted post. Check any text edits before publishing." : "";
  $("ai-result").replaceChildren(); $("ai-runs").replaceChildren(); $("ai-prompt").value = "";
  buttons();
}
function renderRun(run) {
  const result = $("ai-result"); result.replaceChildren();
  const status = run.evaluation?.passed ? "Checks passed. Review the draft, then choose publish." : run.error || "Checks need attention. You can save this as a draft.";
  $("ai-status").textContent = status;
  const list = document.createElement("ul");
  for (const issue of run.evaluation?.issues || []) { const item = document.createElement("li"); item.textContent = issue; list.append(item); }
  for (const citation of run.draft?.citations || []) {
    const source = run.sources?.find((s) => s.chunkId === citation.chunkId);
    if (!source) continue;
    const item = document.createElement("li"), link = document.createElement("a");
    link.textContent = source.title; link.href = `#/post/${encodeURIComponent(source.postId)}`; link.target = "_blank"; link.rel = "noopener";
    item.append(link, document.createTextNode(` — “${citation.quote}”`)); list.append(item);
  }
  result.append(list);
  if (run.usage) {
    const usage = document.createElement("p");
    usage.textContent = `${run.usage.inputTokens || 0} input · ${run.usage.outputTokens || 0} output tokens · ${run.usage.embeddingTokens || 0} embedding tokens · ${Math.round((run.elapsedMs || 0) / 1000)}s`;
    if (run.estimatedCostUsd != null) usage.textContent += ` · ~$${run.estimatedCostUsd.toFixed(4)}`;
    result.append(usage);
  }
}
function applyRun(run) {
  if (!run.draft) return;
  runId = run.runId;
  const values = [run.draft.title, run.draft.category, run.draft.content, (run.draft.tags || []).join(", ")];
  fields.forEach((id, i) => { $(id).value = values[i]; });
  $("compose-status").value = "draft"; onDraft(); renderRun(run); buttons();
}
function replaceWith(action) {
  if (fields.some((id) => id !== "compose-category" && $(id).value.trim())) {
    showConfirm({ heading: "Replace the current text?", text: "The assistant draft will replace your title, category, tags and text. Save any edits you want to keep first.", confirmLabel: "replace text" }, action);
  } else action();
}
async function request(path, body, apply) {
  if (busy) return;
  const current = version, token = getToken(), before = JSON.stringify(draft()); busy = true; buttons();
  $("ai-status").textContent = apply ? "Finding your voice and drafting…" : "Checking the current text…";
  try {
    const { run } = await api("POST", path, body);
    if (current !== version || token !== getToken()) return;
    if (before !== JSON.stringify(draft())) { $("ai-status").textContent = "Text changed during the run. Your edits are kept; find the result in recent drafts."; return; }
    runId = run.runId;
    if (apply) applyRun(run); else renderRun(run);
  } catch (err) {
    if (current === version && token === getToken()) $("ai-status").textContent = err.message;
  } finally { if (current === version) { busy = false; buttons(); } }
}
export function initAssistant(syncStatus) {
  onDraft = syncStatus;
  $("ai-generate").addEventListener("click", () => {
    const prompt = $("ai-prompt").value.trim();
    if (!prompt) { $("ai-status").textContent = "Add an idea to draft from."; return; }
    replaceWith(() => request("/ai/draft", { prompt }, true));
  });
  $("ai-evaluate").addEventListener("click", () => request("/ai/evaluate", { runId, draft: draft() }, false));
  fields.forEach((id) => $(id).addEventListener("input", () => {
    if (runId) $("ai-status").textContent = "Text changed. Check it again before publishing.";
  }));
  $("ai-history").addEventListener("click", async () => {
    const current = version, token = getToken();
    try {
      const { runs } = await api("GET", "/ai/runs");
      if (current !== version || token !== getToken()) return;
      const container = $("ai-runs"); container.replaceChildren();
      if (!runs.length) container.textContent = "No drafts yet.";
      for (const run of runs) {
        const button = document.createElement("button"); button.type = "button"; button.className = "ghost-btn";
        button.textContent = `${run.draft?.title || "Unfinished run"} · ${run.status}`;
        button.addEventListener("click", () => replaceWith(async () => {
          try {
            const data = await api("GET", `/ai/runs/${run.runId}`);
            if (current === version && token === getToken()) { applyRun(data.run); renderRun(data.run); }
          } catch (err) { if (current === version) $("ai-status").textContent = err.message; }
        }));
        container.append(button);
      }
    } catch (err) { if (current === version && token === getToken()) $("ai-status").textContent = err.message; }
  });
  resetAssistant();
}
