import { ANALYTICS_ENABLED } from "./config.js";
import { getToken } from "./auth.js";
import { createNavigationTracker } from "./analytics-state.js";

const tracker = createNavigationTracker();
let referrer = "";
try {
  const hostname = new URL(document.referrer).hostname;
  if (hostname !== location.hostname) referrer = hostname;
} catch { /* A missing referrer is direct traffic. */ }

export const beginNavigation = (key) => tracker.begin(key, !!getToken());
export const isCurrentNavigation = (ticket) => tracker.isCurrent(ticket);

export function trackPageview(ticket, target, postId) {
  if (!ANALYTICS_ENABLED || !tracker.complete(ticket, !!getToken())) return;
  const body = { target, referrer };
  if (postId) body.postId = postId;
  // Collection failure is deliberately isolated from rendering, with no retries.
  void fetch("/api/analytics/pageview", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), keepalive: true,
  }).catch(() => {});
}
