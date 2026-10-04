const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "public/js/appearance-state.js")));

describe("appearance state", () => {
  test("restores valid themes and ignores invalid persisted values", async () => {
    const { restoreAppearance } = await load();
    assert.deepEqual(restoreAppearance({ theme: "dark" }),
      { theme: "dark", ambient: "drizzle", sunPrev: null, moonPrev: null });
    assert.deepEqual(restoreAppearance({ theme: "unknown", sun: "oops" }),
      { theme: "dark", ambient: "drizzle", sunPrev: null, moonPrev: null });
    assert.deepEqual(restoreAppearance({ theme: "moon", moonPrev: "light" }),
      { theme: "moon", ambient: "moon", sunPrev: null, moonPrev: "light" });
    assert.deepEqual(restoreAppearance({ theme: "light", sun: "1", sunPrev: "moon", moonPrev: "dark" }),
      { theme: "light", ambient: "sun", sunPrev: "moon", moonPrev: "dark" });
  });

  test("moon restores its previous base theme", async () => {
    const { restoreAppearance, changeAppearance } = await load();
    const light = restoreAppearance({ theme: "light" });
    const moon = changeAppearance(light, "moon");
    assert.deepEqual(moon, { theme: "moon", ambient: "moon", sunPrev: null, moonPrev: "light" });
    assert.deepEqual(changeAppearance(moon, "moon"), light);
  });

  test("sun temporarily suspends moon and restores it with its original memory", async () => {
    const { restoreAppearance, changeAppearance } = await load();
    const moon = restoreAppearance({ theme: "moon", moonPrev: "dark" });
    const sun = changeAppearance(moon, "sun");
    assert.deepEqual(sun, { theme: "light", ambient: "sun", sunPrev: "moon", moonPrev: "dark" });
    assert.deepEqual(changeAppearance(sun, "sun"), moon);
    assert.deepEqual(changeAppearance(sun, "theme"),
      { theme: "light", ambient: "none", sunPrev: null, moonPrev: null });
  });

  test("moon entered from sun remembers the underlying base theme", async () => {
    const { restoreAppearance, changeAppearance } = await load();
    const sun = changeAppearance(restoreAppearance({ theme: "dark" }), "sun");
    const moon = changeAppearance(sun, "moon");
    assert.equal(moon.moonPrev, "dark");
    assert.equal(moon.sunPrev, null);
    assert.equal(changeAppearance(moon, "moon").ambient, "drizzle");
  });
});
