// lib/studio/lipsync.mjs
// Lip-sync: Rhubarb Lip Sync (mouth cues -> JSON) wrapper.
// Rhubarb outputs phoneme mouth cues (A-H, X) with start/end times.

import { spawnSync } from "node:child_process";

export function generateMouthCues({ audioPath, dialogText, rhubarbBin = "rhubarb" }) {
  const args = ["-f", "json", "-o", "-", audioPath];
  if (dialogText) args.unshift("-d", dialogText);
  const r = spawnSync(rhubarbBin, args, { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
  if (r.status !== 0) return { ok: false, error: r.stderr || "rhubarb failed", cues: [] };
  try {
    const parsed = JSON.parse(r.stdout);
    return { ok: true, cues: parsed.mouthCues || [] };
  } catch (e) {
    return { ok: false, error: String(e), cues: [] };
  }
}

export function cuesToFrames(cues, fps = 30) {
  return cues.map((c) => ({
    frame: Math.round(c.start * fps),
    endFrame: Math.round(c.end * fps),
    mouth: c.value,
  }));
}
