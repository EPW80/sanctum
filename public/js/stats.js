import { chartDays } from "./stats-data.js";
import { api } from "./api.js";
import { getToken } from "./auth.js";
import { ANALYTICS_ENABLED, REACTIONS } from "./config.js";
import { escHtml } from "./utils.js";

const $ = (id) => document.getElementById(id);
let version = 0;
let active = false;

export function clearStats() {
  active = false;
  version++;
  $("stats-content").replaceChildren();
  $("stats-status").textContent = "";
  $("stats-retry").classList.add("hidden");
  $("stats-view").classList.add("hidden");
  $("stats-content").removeAttribute("aria-busy");
}

export async function showStats() {
  active = true;
  $("stats-view").classList.remove("hidden");
  await loadStats();
}

async function loadStats() {
  const request = ++version;
  const content = $("stats-content");
  content.replaceChildren();
  $("stats-retry").classList.add("hidden");
  if (!ANALYTICS_ENABLED) {
    $("stats-status").textContent = "analytics is disabled";
    return;
  }
  $("stats-status").textContent = "loading stats…";
  content.setAttribute("aria-busy", "true");
  try {
    const data = await api("GET", `/analytics/summary?days=${$("stats-range").value}`);
    if (request !== version || !active || !getToken()) return;
    if (!data.enabled) {
      $("stats-status").textContent = "analytics is disabled";
      return;
    }
    $("stats-status").textContent = data.totals.pageviews || data.totals.reactions
      ? "" : "no activity recorded in this period";
    renderStats(data);
  } catch {
    if (request !== version || !active || !getToken()) return;
    $("stats-status").textContent = "could not load stats";
    $("stats-retry").classList.remove("hidden");
  } finally {
    if (request === version) content.removeAttribute("aria-busy");
  }
}

const count = (n) => escHtml(Number(n).toLocaleString("en-US"));
function ranking(title, rows, label) {
  return `<section class="stats-ranking"><h3>${title}</h3>${rows.length
    ? `<table><thead><tr><th scope="col">${label}</th><th scope="col">pageviews</th></tr></thead><tbody>${rows.map((r) =>
      `<tr><td>${escHtml(r.title || r.source)}</td><td>${count(r.pageviews)}</td></tr>`).join("")}</tbody></table>`
    : `<p>no activity yet</p>`}</section>`;
}

function renderStats(data) {
  const bars = chartDays(data.daily);
  const max = Math.max(1, ...bars.map((d) => d.pageviews));
  $("stats-content").innerHTML = `
    <div class="stats-cards">
      <div><span>views</span><strong>${count(data.totals.pageviews)}</strong></div>
      <div><span>reactions</span><strong>${count(data.totals.reactions)}</strong></div>
    </div>
    <section class="stats-chart-panel"><h3>daily views</h3>
      <div class="stats-chart" role="img" aria-label="Daily pageviews; exact counts are in the daily totals table below.">
        ${bars.map((d) => `<div class="stats-bar" style="--bar-height:${d.pageviews / max * 100}%" title="${escHtml(d.date)}${d.endDate ? ` – ${escHtml(d.endDate)}` : ""}: ${count(d.pageviews)} views"></div>`).join("")}
      </div>
      <p class="stats-chart-labels"><span>${data.days - 1} days ago</span><span>today</span></p>
      <details><summary>daily totals</summary><div class="stats-table-scroll"><table><thead><tr><th scope="col">date (UTC)</th><th scope="col">pageviews</th><th scope="col">reactions</th></tr></thead><tbody>
        ${data.daily.map((d) => `<tr><th scope="row">${escHtml(d.date)}</th><td>${count(d.pageviews)}</td><td>${count(d.reactions)}</td></tr>`).join("")}
      </tbody></table></div></details>
    </section>
    <div class="stats-rankings">${ranking("popular posts", data.topPosts, "post")}${ranking("referral sources", data.sources, "source")}</div>
    <section><h3>reactions</h3><ul class="stats-reactions">${REACTIONS.map((r) => `<li>${escHtml(r.label)} <strong>${count(data.reactions[r.key] || 0)}</strong></li>`).join("")}</ul></section>`;
}

export function initStats() {
  const updateRange = () => {
    document.querySelectorAll("[data-days]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.days === $("stats-range").value)));
    if (active) void loadStats();
  };
  $("stats-range").addEventListener("change", updateRange);
  document.querySelectorAll("[data-days]").forEach((button) => button.addEventListener("click", () => { $("stats-range").value = button.dataset.days; updateRange(); }));
  $("stats-retry").addEventListener("click", () => { if (active) void loadStats(); });
}
