// lib/studio/render-dispatcher.mjs
// Render dispatcher: local preview (remotion still) vs cloud (coldframe, up to 20 free GitHub machines).

import { spawnSync } from "node:child_process";

export function localPreview({ comp, frame = 0, scale = 0.25, out = "out/preview.png" }) {
  const r = spawnSync("npx", ["remotion", "still", comp, `--frame=${frame}`, `--scale=${scale}`, out], { encoding: "utf8" });
  return { ok: r.status === 0, stdout: r.stdout || "", stderr: r.stderr || "" };
}

export function cloudRender({ comp, chunks = 8, out = "out/cloud/" }) {
  // coldframe splits frames across free GitHub machines; requires GitHub Actions setup.
  const r = spawnSync("npx", ["github:Razee4315/coldframe", "render", comp, `--chunks`, String(chunks), out], { encoding: "utf8", timeout: 600000 });
  return { ok: r.status === 0, stdout: r.stdout || "", stderr: r.stderr || "" };
}

export function dispatch(mode, params) {
  if (mode === "preview") return localPreview(params);
  if (mode === "cloud") return cloudRender(params);
  throw new Error(`unknown render mode: ${mode}`);
}
