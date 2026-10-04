// === Moon phase (pure) ===
// Date → lunar phase, illumination and sky position. No DOM, so it is unit
// tested directly (test/frontend-units.test.js).

// Mean synodic month, in days, and a known new moon (2000-01-06 18:14 UTC).
export const SYNODIC_DAYS = 29.530588853;
const NEW_MOON_REF = Date.UTC(2000, 0, 6, 18, 14);

export const PHASE_NAMES = [
  "new moon",
  "waxing crescent",
  "first quarter",
  "waxing gibbous",
  "full moon",
  "waning gibbous",
  "last quarter",
  "waning crescent",
];

// age: days since the last new moon. phase: 0..1 through the cycle (0 new,
// .25 first quarter, .5 full, .75 last quarter). lit: illuminated fraction 0..1.
// name: one of 8 buckets, each centred on its phase (new moon spans ±1/16).
export function moonInfo(date) {
  const days = (date.getTime() - NEW_MOON_REF) / 864e5;
  const age = ((days % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS;
  const phase = age / SYNODIC_DAYS;
  const lit = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const name = PHASE_NAMES[Math.round(phase * 8) % 8];
  return { age, phase, lit, name };
}

export const moonLabel = (info) =>
  `moon · ${info.name} · ${Math.round(info.lit * 100)}% lit`;

// Where the moon sits in a W×H sky at local time `date`: it rises on the left
// at 18:00, peaks top-centre at midnight and sets on the right toward 06:00
// (the same 12-hour arc then repeats through the day). R is its on-screen
// radius, larger on narrow screens.
export function moonPosition(date, W, H) {
  const f = (((date.getHours() + 6) % 12) + date.getMinutes() / 60) / 12;
  return {
    f,
    x: W * (0.12 + 0.76 * f),
    y: H * (0.3 - 0.16 * Math.sin(Math.PI * f)),
    R: Math.min(W, H) * (W < 500 ? 0.075 : 0.055),
  };
}
