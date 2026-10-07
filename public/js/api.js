import { getToken } from "./auth.js";
import { apiErrorMessage } from "./utils.js";

// === API ===
// Errors carry the HTTP status (0 for a network failure) so callers can tell
// "not found" from "unreachable". A non-JSON error page (proxy 502, body-parser
// 413) still yields a readable message instead of a JSON parse error.
export async function api(method, path, body) {
  const opts = { method, headers: {} };
  const token = getToken();
  if (token) opts.headers["Authorization"] = `Bearer ${token}`;
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, opts);
  } catch {
    throw Object.assign(new Error("network error — check your connection"), { status: 0 });
  }
  let data = null;
  try {
    data = await res.json();
  } catch { /* non-JSON body */ }
  if (!res.ok)
    throw Object.assign(new Error(apiErrorMessage(res.status, data)), { status: res.status });
  return data || {};
}
