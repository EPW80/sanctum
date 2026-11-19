import "./storage-migration.js";
// === Admin session ===
// The master token is typed once at login and exchanged for a short-lived
// session token (POST /api/auth/session). Only the session token is kept, in
// memory and sessionStorage. Other modules read it through getToken() because
// an imported binding can't be reassigned. This module uses fetch directly:
// api.js imports it, so importing api.js here would create a cycle.
const KEY = "sanctum_admin_token";
let adminToken = sessionStorage.getItem(KEY) || null;
let lastRenewal = 0;
const RENEW_AFTER_MS = 5 * 60 * 1000;

export const getToken = () => adminToken;
// Memory only — used to try a token before it is verified.
export const setToken = (token) => {
  adminToken = token;
};
export function saveSession() {
  sessionStorage.setItem(KEY, adminToken);
  lastRenewal = Date.now();
  resetSessionTimer();
  window.dispatchEvent(new Event("sanctum-session"));
}
export function clearSession() {
  clearTimeout(sessionTimer);
  adminToken = null;
  sessionStorage.removeItem(KEY);
  window.dispatchEvent(new Event("sanctum-session"));
}

// Exchange the current credential (master token at login, or a live session
// token) for a fresh session token. Resolves false on an auth failure.
export async function startSession() {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (res.status === 401) return false;
  const data = res.ok ? await res.json().catch(() => null) : null;
  if (!data || typeof data.token !== "string") throw new Error("could not start session");
  adminToken = data.token;
  saveSession();
  return true;
}

function renew() {
  if (!adminToken || Date.now() - lastRenewal < RENEW_AFTER_MS) return;
  lastRenewal = Date.now();
  startSession()
    .then((ok) => { if (!ok) expire(); })
    .catch(() => { lastRenewal = 0; }); // Network blip: retry on next activity.
}

function expire() {
  clearSession();
  location.hash = "#/";
}

// === Session Timeout (30 min inactivity) ===
const SESSION_MS = 30 * 60 * 1000;
let sessionTimer = null;
export function resetSessionTimer() {
  clearTimeout(sessionTimer);
  if (adminToken) sessionTimer = setTimeout(expire, SESSION_MS);
}
const onActivity = () => { resetSessionTimer(); renew(); };
document.addEventListener("click", onActivity);
document.addEventListener("keydown", onActivity);

// A pre-session build stored the master token itself. Remove it from storage
// now, then swap it for a session token (or drop it if it no longer works).
if (adminToken && !adminToken.startsWith("sess.")) {
  sessionStorage.removeItem(KEY);
  startSession().then((ok) => { if (!ok) clearSession(); }).catch(clearSession);
} else if (adminToken) {
  renew();
}
