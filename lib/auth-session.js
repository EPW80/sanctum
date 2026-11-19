// Short-lived admin sessions. The master AUTH_TOKEN is sent once, at login, and
// exchanged for a signed session token; the browser only ever stores the
// session token. Format: sess.<issuedMs>.<expiresMs>.<hex hmac-sha256>.
// The HMAC key is AUTH_TOKEN, so rotating it revokes every session.
const crypto = require("node:crypto");

const SESSION_TTL_MS = 30 * 60 * 1000; // matches the client inactivity timer
const SESSION_MAX_MS = 12 * 60 * 60 * 1000; // absolute cap, renewals included

const mac = (secret, issued, expires) =>
  crypto
    .createHmac("sha256", secret)
    .update(`sanctum-session.${issued}.${expires}`)
    .digest();

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function issueSession(secret, now = Date.now(), issued = now) {
  const expires = Math.min(now + SESSION_TTL_MS, issued + SESSION_MAX_MS);
  return {
    token: `sess.${issued}.${expires}.${mac(secret, issued, expires).toString("hex")}`,
    expiresAt: expires,
  };
}

// Returns { issued, expires } for a valid unexpired session token, else null.
function verifySession(secret, token, now = Date.now()) {
  if (!secret || typeof token !== "string") return null;
  const m = /^sess\.(\d{13})\.(\d{13})\.([a-f0-9]{64})$/.exec(token);
  if (!m) return null;
  const issued = Number(m[1]);
  const expires = Number(m[2]);
  const expected = mac(secret, issued, expires);
  if (!crypto.timingSafeEqual(Buffer.from(m[3], "hex"), expected)) return null;
  if (!(now < expires) || issued > now || expires - issued > SESSION_MAX_MS) return null;
  return { issued, expires };
}

function bearer(req) {
  const header = req.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ")
    ? header.slice(7)
    : null;
}

// True for the master token or a live session token.
function credentialValid(secret, req, now = Date.now()) {
  const token = bearer(req);
  if (!secret || !token) return false;
  if (token.startsWith("sess.")) return !!verifySession(secret, token, now);
  return safeEqual(token, secret);
}

module.exports = {
  SESSION_TTL_MS,
  SESSION_MAX_MS,
  issueSession,
  verifySession,
  credentialValid,
  bearer,
  safeEqual,
};
