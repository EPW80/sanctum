const { test } = require("node:test");
const assert = require("node:assert/strict");
const s = require("../lib/auth-session");

const SECRET = "a".repeat(64);
const req = (token) => ({ headers: token === undefined ? {} : { authorization: `Bearer ${token}` } });

test("session: issue then verify; expires after the TTL", () => {
  const now = 1_700_000_000_000;
  const { token, expiresAt } = s.issueSession(SECRET, now);
  assert.equal(expiresAt, now + s.SESSION_TTL_MS);
  assert.deepEqual(s.verifySession(SECRET, token, now + 1000), { issued: now, expires: expiresAt });
  assert.equal(s.verifySession(SECRET, token, expiresAt), null);
});

test("session: renewal is capped at the absolute maximum from first issue", () => {
  const issued = 1_700_000_000_000;
  const late = issued + s.SESSION_MAX_MS - 60_000;
  const { expiresAt } = s.issueSession(SECRET, late, issued);
  assert.equal(expiresAt, issued + s.SESSION_MAX_MS);
});

test("session: wrong secret, tampering, and malformed tokens fail", () => {
  const now = 1_700_000_000_000;
  const { token } = s.issueSession(SECRET, now);
  assert.equal(s.verifySession("b".repeat(64), token, now), null);
  const [, i, e, m] = token.split(".");
  assert.equal(s.verifySession(SECRET, `sess.${i}.${Number(e) + 1}.${m}`, now), null);
  for (const bad of ["", "sess.", "sess.1.2.3", `sess.${i}.${e}.${m.toUpperCase()}`, null, 42]) {
    assert.equal(s.verifySession(SECRET, bad, now), null);
  }
});

test("credentialValid accepts master or live session only", () => {
  const { token } = s.issueSession(SECRET);
  assert.equal(s.credentialValid(SECRET, req(SECRET)), true);
  assert.equal(s.credentialValid(SECRET, req(token)), true);
  assert.equal(s.credentialValid(SECRET, req("nope")), false);
  assert.equal(s.credentialValid(SECRET, req()), false);
  assert.equal(s.credentialValid(undefined, req(SECRET)), false);
  assert.equal(s.credentialValid(SECRET, { headers: { authorization: `Basic ${SECRET}` } }), false);
});
