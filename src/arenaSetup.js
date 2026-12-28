// src/arenaSetup.js
// The shape of everything a visitor enters before a battle. App holds it, so it survives
// moving between pages; the arena reads and edits it.
import { checkClientBlocked } from "./clientBlocklist";

// Default framing of a fighter's picture. Above centre, because character art is usually
// taller than the stage and the face is near the top.
export const DEFAULT_ADJUST = { x: 50, y: 18, zoom: 1 };

export const EMPTY_FIGHTER = {
  name: "",
  universe: "",
  image: null, // a picture the visitor supplied; null means look one up
  adjust: DEFAULT_ADJUST,
  feats: [],
  draft: "", // the feat being typed, not added yet
};

export const FEAT_MAX_LENGTH = 100;
// Mirrors MAX_CLAIMS in api/battle.js, which rejects the whole battle past this many feats.
export const FEAT_MAX_COUNT = 20;

// The fighter with the feat being typed added to its list. Unchanged when there is nothing
// to add, the wording is blocked, or the list is full.
export function withDraft(fighter) {
  const draft = fighter.draft.trim();
  if (!draft || fighter.feats.length >= FEAT_MAX_COUNT || checkClientBlocked(draft)) return fighter;
  return { ...fighter, feats: [...fighter.feats, draft], draft: "" };
}

export const EMPTY_SETUP = {
  fighters: [EMPTY_FIGHTER, EMPTY_FIGHTER],
  settings: {
    battleType: "Standard Fight",
    location: "Neutral Terrain",
    power: "Canon Only",
    depth: "Quick Verdict",
  },
};

// Every choice for each setting. The values are the ones api/battle.js accepts; the notes
// say in plain words what each one tells the judge.
export const SETTINGS = [
  {
    key: "battleType",
    label: "Battle type",
    options: [
      { value: "Standard Fight", note: "Both fight seriously to win" },
      { value: "In-Character", note: "Mercy, arrogance and habits included" },
      { value: "Out of Character", note: "Best moves first, no holding back" },
      { value: "Battle of Wits", note: "Planning and intellect decide it" },
      { value: "Speed Blitz", note: "Whoever strikes first has the edge" },
    ],
  },
  {
    key: "location",
    label: "Location",
    options: [
      { value: "Neutral Terrain", note: "No advantage to either side" },
      { value: "Urban City", note: "Buildings, cover and close quarters" },
      { value: "Space", note: "No air and nowhere to stand" },
      { value: "Their Home Universe", note: "Each fighter's own rules apply" },
    ],
  },
  {
    key: "power",
    label: "Power level",
    options: [
      { value: "Canon Only", note: "Best showing in the original work" },
      { value: "Composite", note: "Adds databooks, films and spin-offs" },
      { value: "Post-Series Peak", note: "The strongest they have ever been" },
      { value: "Current", note: "As of the latest point in the story" },
    ],
  },
  {
    key: "depth",
    label: "Depth",
    options: [
      { value: "Quick Verdict", note: "Two paragraphs and a short fight scene" },
      { value: "Detailed Analysis", note: "Three or four paragraphs and a short fight scene" },
      { value: "Deep Dive", note: "Five paragraphs and a short fight scene" },
    ],
  },
];
