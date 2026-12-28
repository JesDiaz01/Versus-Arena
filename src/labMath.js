// src/labMath.js
// The Lab's units, energy scale and wording, shared by every calculator so that two of them
// can never disagree about the same number.

// What one of each unit is worth in kilograms, metres per second, metres, seconds and joules.
export const MASS = { kg: 1, g: 1e-3, lb: 0.453592, tons: 1e3, kilotons: 1e6 };
export const SPEED = { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, Mach: 343, "× light speed": 299792458 };
export const LENGTH = { m: 1, km: 1e3, ft: 0.3048, mi: 1609.34 };
export const TIME = { sec: 1, ms: 1e-3, min: 60, hr: 3600 };
export const ENERGY = { J: 1, kJ: 1e3, MJ: 1e6, GJ: 1e9, "tons TNT": 4.184e9, "kilotons TNT": 4.184e12, "megatons TNT": 4.184e15 };

// Past this, squaring a speed or cubing a diameter could run off the end of what a number holds.
const LARGEST = 1e60;

// What a visitor typed, times the unit's worth. Null until it is a usable amount: every
// quantity here is a size, so zero and negative numbers mean nothing.
export function amount(text, worth = 1) {
  const typed = parseFloat(text);
  return typed > 0 && typed <= LARGEST ? typed * worth : null;
}

// Why a typed number can't be used, or "" when it can (or when nothing usable is typed yet).
export function amountProblem(text) {
  const typed = parseFloat(text);
  if (typed < 0) return "Enter a number above zero.";
  if (typed > LARGEST) return "That number is too large.";
  return "";
}

// The energy scale, weakest first. A tier starts at `min` joules and runs up to the next one.
export const ENERGY_TIERS = [
  { tier: "Wall level", min: 1e3, example: "Shattering concrete, breaking through a wall" },
  { tier: "Building level", min: 1e6, example: "Destroying a house or small building" },
  { tier: "City Block level", min: 1e9, example: "Leveling a city block" },
  { tier: "City level", min: 1e12, example: "Destroying a large city" },
  { tier: "Island level", min: 1e16, example: "Sinking or destroying an island" },
  { tier: "Country level", min: 1e20, example: "Devastating a whole country" },
  { tier: "Continent level", min: 1e24, example: "Wrecking a continent" },
  { tier: "Moon level", min: 1e28, example: "Destroying a moon" },
  { tier: "Planet level", min: 1e32, example: "Destroying an Earth-sized planet" },
  { tier: "Star level", min: 1e44, example: "Blowing up a sun" },
  { tier: "Solar System level or beyond", min: 1e48, example: "Destroying an entire star system" },
];

export function classifyTier(joules) {
  const reached = ENERGY_TIERS.filter((t) => joules >= t.min);
  return reached.length ? reached[reached.length - 1].tier : "Below Wall level";
}

// 1e28 -> "10²⁸"
export function powerOfTen(n) {
  return "10" + String(Math.round(Math.log10(n))).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[d]);
}

export function fmtNumber(n) {
  if (n < 0.001 || n >= 1e6) return n.toExponential(2);
  if (n < 1) return String(Number(n.toPrecision(3)));
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

// The first [unit, worth, limit] that holds `n`, going by the rounded number: 999,999 J has to
// read "1.00 MJ", never "1000.00 kJ". Undefined once `n` outgrows the last one.
function unitFor(n, units, places = 2) {
  return units.find(([, worth, limit = 1e3]) => Number((n / worth).toFixed(places)) < limit);
}

// An amount in the unit that suits its size, or in powers of ten of the first unit when it is
// too big for all of them.
function inUnits(n, units) {
  const [unit, worth] = unitFor(n, units) || [];
  if (!unit) return `${n.toExponential(2)} ${units[0][0]}`;
  return `${worth === 1 ? fmtNumber(n) : (n / worth).toFixed(2)} ${unit}`;
}

export const fmtJoules = (j) => inUnits(j, [["J", 1], ["kJ", 1e3], ["MJ", 1e6], ["GJ", 1e9]]);
export const fmtMass = (kg) => inUnits(kg, [["kg", 1], ["tons", 1e3], ["kilotons", 1e6]]);

export function fmtLength(m) {
  const [unit, worth] = unitFor(m, [["mm", 1e-3, 10], ["cm", 1e-2, 100], ["m", 1], ["km", 1e3, Infinity]]);
  return `${fmtNumber(m / worth)} ${unit}`;
}

// Minutes and hours only when they come out whole: "90 seconds" says more than "1.5 minutes".
export function fmtTime(s) {
  const isWhole = (worth) => s < 1e9 && s % worth === 0;
  const whole = isWhole(3600) ? ["hour", 3600] : isWhole(60) ? ["minute", 60] : ["second", 1];
  const [unit, worth] = unitFor(s, [["nanosecond", 1e-9], ["microsecond", 1e-6], ["millisecond", 1e-3]]) || whole;
  const shown = fmtNumber(s / worth);
  return `${shown} ${unit}${shown === "1" ? "" : "s"}`;
}

// The label of the first row whose limit `n` is under.
function firstUnder(rows, n) {
  return rows.find(([limit]) => n < limit)[1];
}

// An energy as something familiar, or "" once it is too big for one to help. The tier itself
// always comes from classifyTier, so nothing here may name a level.
export function compareEnergy(joules) {
  if (joules < ENERGY["tons TNT"] / 1e3) {
    return "about as much as " + firstUnder([
      [100, "a light tap"],
      [1e3, "a solid punch"],
      [5e4, "a rifle shot"],
      [1e6, "a car crash"],
      [Infinity, "a few sticks of dynamite"],
    ], joules);
  }
  const tons = joules / ENERGY["tons TNT"];
  const [unit, size] = unitFor(tons, [["kg", 1e-3], ["tons", 1], ["kilotons", 1e3], ["megatons", 1e6], ["gigatons", 1e9]], 1) || [];
  return unit ? `about ${(tons / size).toFixed(1)} ${unit} of TNT` : "";
}

export function compareMass(kg) {
  return firstUnder([
    [50, "a heavy bag of groceries"],
    [150, "a strong human's deadlift"],
    [500, "a grand piano"],
    [2e3, "a small car"],
    [1e4, "a delivery truck"],
    [5e4, "a city bus"],
    [2e5, "a loaded semi-trailer convoy"],
    [1e6, "a commercial airliner"],
    [1e7, "a large building"],
    [1e8, "a cruise ship"],
    [1e9, "a skyscraper"],
    [1e11, "a small mountain"],
    [1e15, "a mountain range"],
    [1e18, "a small moon"],
    [1e23, "the Moon"],
    [1e29, "a planet"],
    [Infinity, "a star"],
  ], kg);
}

export function compareSpeed(ms) {
  const mach = ms / SPEED.Mach;
  const light = ms / SPEED["× light speed"];
  if (light >= 1) return "faster than light (beyond physics)";
  if (light >= 0.1) return "relativistic (a real fraction of light speed)";
  if (light >= 0.01) return "sub-relativistic, almost incomprehensibly fast";
  if (mach >= 5) return "hypersonic, like a re-entering spacecraft";
  if (mach >= 1) return "supersonic, like a fighter jet breaking the sound barrier";
  return firstUnder([
    [2, "like a slow, casual stroll"],
    [4, "like a brisk walk"],
    [6, "like a light jog"],
    [12, "like a person on a steady run"],
    [25, "like an Olympic sprinter (Usain Bolt tops ~27 mph)"],
    [70, "like a pro cyclist sprinting"],
    [150, "like a car speeding down the highway"],
    [400, "like a Formula 1 car at top speed"],
    [Infinity, "like a jet airliner"],
  ], ms / SPEED.mph);
}

export function compareReaction(s) {
  return firstUnder([
    [1e-6, "superhuman, far beyond biological possibility"],
    [1e-3, "vastly superhuman reaction"],
    [0.05, "well beyond human (humans react in ~0.25s)"],
    [0.25, "peak-human to enhanced reaction"],
    [Infinity, "within normal human range"],
  ], s);
}

// The sentence each tool offers to copy into a battle. Every one has to fit the arena's feat
// box (FEAT_MAX_LENGTH in arenaSetup.js) whatever the numbers are, or its end is cut off.
export const featText = {
  kinetic: (joules) => `Strikes with ${fmtJoules(joules)} of kinetic energy, ${classifyTier(joules)}`,
  speed: (ms) => `Moves at ${fmtNumber(ms / SPEED.mph)} mph, Mach ${fmtNumber(ms / SPEED.Mach)}, ${fmtNumber(ms / SPEED["× light speed"] * 100)}% of light speed`,
  crossed: (metres, seconds) => `Covers ${fmtLength(metres)} in ${fmtTime(seconds)}, which is ${fmtNumber(metres / seconds / SPEED.mph)} mph or Mach ${fmtNumber(metres / seconds / SPEED.Mach)}`,
  lift: (kg) => `Lifts ${fmtMass(kg)}, comparable to ${compareMass(kg)}`,
  reaction: (metres, ms) => `Reacts in ${fmtTime(metres / ms)} to a shot from ${fmtLength(metres)} away`,
  durability: (joules) => `Takes a ${fmtJoules(joules)} attack and keeps fighting, ${classifyTier(joules)}`,
  image: (what, joules) => `${what}, worth ${fmtJoules(joules)}, ${classifyTier(joules)}`,
};
