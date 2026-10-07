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
  let readable = true;
  try {
    data = await res.json();
  } catch {
    readable = false;
  }
  if (!res.ok)
    throw Object.assign(new Error(apiErrorMessage(res.status, data)), { status: res.status });
  // A truncated or malformed success body must fail, not look like an empty result.
  if (!readable || !data || typeof data !== "object")
    throw Object.assign(new Error("unexpected response from server"), { status: res.status });
  return data;
}
