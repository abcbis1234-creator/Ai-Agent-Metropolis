// lib/studio/asset-resolver.mjs
// CC0-first asset catalogue resolver. Prefer Kenney/Quaternius/Poly Haven (CC0).
// TripoSR (MIT) and Meshy (CC BY 4.0) for generated assets. Hunyuan3D blocked in EU.

const CC0_SOURCES = ["kenney", "quaternius", "polyhaven"];
const ATTRIBUTION_SOURCES = ["meshy", "aether-ccby"];
const GENERATIVE_SOURCES = ["tripoSR"]; // MIT
const BLOCKED_SOURCES = ["hunyuan3d"]; // not licensed in EU/UK/South Korea

export function resolveAsset({ kind, style }) {
  // Returns a descriptor; actual fetch is caller's responsibility.
  return { kind, style, preferredSources: [...CC0_SOURCES, ...GENERATIVE_SOURCES], blocked: BLOCKED_SOURCES, requiresAttribution: ATTRIBUTION_SOURCES };
}

export function isBlocked(source) {
  return BLOCKED_SOURCES.includes(source);
}

export function requiresAttribution(source) {
  return ATTRIBUTION_SOURCES.includes(source);
}

export const SOURCES = { CC0_SOURCES, ATTRIBUTION_SOURCES, GENERATIVE_SOURCES, BLOCKED_SOURCES };
