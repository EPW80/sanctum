// Pure appearance transitions. The DOM controller owns storage and renderers.
const base = (value) => value === "light" ? "light" : "dark";
const theme = (value) => value === "moon" ? "moon" : base(value);
const ambientFor = (value) => value === "moon" ? "moon" : value === "dark" ? "drizzle" : "none";

export function restoreAppearance(saved = {}) {
  const selected = theme(saved.theme);
  const sun = saved.sun === "1";
  const sunPrev = sun ? ["light", "dark", "moon"].includes(saved.sunPrev) ? saved.sunPrev : "dark" : null;
  const moonPrev = selected === "moon" || sunPrev === "moon" ? base(saved.moonPrev) : null;
  if (sun)
    return { theme: "light", ambient: "sun", sunPrev, moonPrev };
  return { theme: selected, ambient: ambientFor(selected), sunPrev, moonPrev };
}

export function changeAppearance(current, action) {
  if (action === "theme") {
    const remembered = current.ambient === "sun"
      ? current.sunPrev === "moon" ? current.moonPrev : current.sunPrev
      : current.theme === "moon" ? current.moonPrev : current.theme;
    const next = base(remembered) === "dark" ? "light" : "dark";
    return { theme: next, ambient: ambientFor(next), sunPrev: null, moonPrev: null };
  }
  if (action === "moon") {
    if (current.ambient === "moon") {
      const next = base(current.moonPrev);
      return { theme: next, ambient: ambientFor(next), sunPrev: null, moonPrev: null };
    }
    const previous = current.ambient === "sun"
      ? current.sunPrev === "moon" ? current.moonPrev : current.sunPrev
      : current.theme;
    return { theme: "moon", ambient: "moon", sunPrev: null, moonPrev: base(previous) };
  }
  if (action === "sun") {
    if (current.ambient === "sun") {
      const next = theme(current.sunPrev);
      return { theme: next, ambient: ambientFor(next), sunPrev: null,
        moonPrev: next === "moon" ? current.moonPrev : null };
    }
    return { theme: "light", ambient: "sun", sunPrev: current.theme,
      moonPrev: current.theme === "moon" ? current.moonPrev : null };
  }
  return current;
}
