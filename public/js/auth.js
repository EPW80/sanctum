import "./storage-migration.js";
// === Admin session ===
// The token lives in memory and sessionStorage. Other modules read it through
// getToken() because an imported binding can't be reassigned.
let adminToken = sessionStorage.getItem("sanctum_admin_token") || null;

export const getToken = () => adminToken;
// Memory only — used to try a token before it is verified.
export const setToken = (token) => {
  adminToken = token;
};
export function saveSession() {
  sessionStorage.setItem("sanctum_admin_token", adminToken);
  resetSessionTimer();
  window.dispatchEvent(new Event("sanctum-session"));
}
export function clearSession() {
  clearTimeout(sessionTimer);
  adminToken = null;
  sessionStorage.removeItem("sanctum_admin_token");
  window.dispatchEvent(new Event("sanctum-session"));
}

// === Session Timeout (30 min inactivity) ===
const SESSION_MS = 30 * 60 * 1000;
let sessionTimer = null;
export function resetSessionTimer() {
  clearTimeout(sessionTimer);
  if (adminToken)
    sessionTimer = setTimeout(() => {
      clearSession();
      location.hash = "#/";
    }, SESSION_MS);
}
document.addEventListener("click", resetSessionTimer);
document.addEventListener("keydown", resetSessionTimer);
