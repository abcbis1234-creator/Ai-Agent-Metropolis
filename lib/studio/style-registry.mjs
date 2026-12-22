// lib/studio/style-registry.mjs
// The "any style" map: a data-driven registry of free-first 3D short styles.
// Adding a new style = adding one entry + one skill. No code changes.

export const STYLES = {
  roblox: {
    id: "roblox",
    engine: "three.js + Remotion",
    skill: "roblox-reels-skill",
    source: "artemnovitckii/claude-animation-skills",
    visual: "blocky R6 town, studio sky",
    scriptFormula: null,
    paidAlternative: null,
  },
  vox: {
    id: "vox",
    engine: "Three.js + Canvas",
    skill: "explainer-video / claude-animation-skills",
    source: "doorlessai/explainer-video",
    visual: "editorial 3D",
    scriptFormula: null,
    paidAlternative: null,
  },
  kurzgesagt: {
    id: "kurzgesagt",
    engine: "Three.js + Canvas",
    skill: "explainer-video / claude-animation-skills",
    source: "doorlessai/explainer-video",
    visual: "flat-vector 3D",
    scriptFormula: null,
    paidAlternative: null,
  },
  "3b1b": {
    id: "3b1b",
    engine: "Three.js + Canvas",
    skill: "explainer-video",
    source: "doorlessai/explainer-video",
    visual: "mathematical 3D",
    scriptFormula: null,
    paidAlternative: null,
  },
  "low-poly": {
    id: "low-poly",
    engine: "Three.js",
    skill: "claude-animation-skills",
    source: "artemnovitckii/claude-animation-skills",
    visual: "faceted low-poly",
    scriptFormula: null,
    paidAlternative: null,
  },
  minecraft: {
    id: "minecraft",
    engine: "Three.js",
    skill: "claude-animation-skills",
    source: "artemnovitckii/claude-animation-skills",
    visual: "voxel",
    scriptFormula: null,
    paidAlternative: null,
  },
  ps2: {
    id: "ps2",
    engine: "Three.js",
    skill: "claude-animation-skills",
    source: "artemnovitckii/claude-animation-skills",
    visual: "low-res era look",
    scriptFormula: null,
    paidAlternative: null,
  },
  sims: {
    id: "sims",
    engine: "Three.js",
    skill: "claude-animation-skills",
    source: "artemnovitckii/claude-animation-skills",
    visual: "isometric life",
    scriptFormula: null,
    paidAlternative: null,
  },
  "blender-explainer": {
    id: "blender-explainer",
    engine: "Blender + Remotion",
    skill: "explainer3d",
    source: "nullkiro/explainer3d",
    visual: "cinematic 3D",
    scriptFormula: null,
    paidAlternative: null,
  },
  "character-explainer": {
    id: "character-explainer",
    engine: "Remotion + PNG poses",
    skill: "video-character-explainer",
    source: "claude-animation-skills",
    visual: "talking mascot, lip-sync, pose switching",
    scriptFormula: null,
    paidAlternative: null,
  },
  "motion-reel": {
    id: "motion-reel",
    engine: "Remotion",
    skill: "tvhead-studio",
    source: "tvhead-studio",
    visual: "5 sub-styles (kinetic mascot, 3D tower, film set, anime opening, phone shot)",
    scriptFormula: null,
    paidAlternative: null,
  },
  "zach-d-films": {
    id: "zach-d-films",
    engine: "three.js + Remotion",
    skill: "zach-d-films",
    source: "artemnovitckii/claude-animation-skills",
    visual: "cartoon people, blue studio sky, slow-mo impacts, red ripple, 1-3 word captions",
    scriptFormula: "Myth -> Twist -> Mechanism A -> Mechanism B -> Kicker",
    beatTiming: { hook: "0-2s", but: "~6s", escalation: "6-25s", kicker: "last 2-3s" },
    paidAlternative: "Anil-matcha/zack-d-films (Veo 3.1 via MuAPI)",
  },
  "blocky-horror": {
    id: "blocky-horror",
    engine: "Blender Python",
    skill: "blocky-horror-shorts",
    source: "claude-animation-skills",
    visual: "vertical 9:16 3D animated horror short, blocky characters",
    scriptFormula: null,
    paidAlternative: null,
  },
};

export function getStyle(id) {
  return STYLES[id] || null;
}

export function listStyles() {
  return Object.keys(STYLES);
}

export function hasStyle(id) {
  return Object.prototype.hasOwnProperty.call(STYLES, id);
}

export function registerStyle(id, entry) {
  if (!id || typeof id !== "string") throw new Error("style id required");
  if (!entry || typeof entry !== "object") throw new Error("style entry required");
  STYLES[id] = { id, ...entry };
  return STYLES[id];
}
