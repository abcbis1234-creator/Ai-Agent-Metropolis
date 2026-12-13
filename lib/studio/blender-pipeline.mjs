// Blender headless pipeline — deterministic GLB generation from specs.
// The script builder and mesh checker are pure/testable; execution is
// availability-gated: without a Blender binary the runner reports
// { available: false } and NEVER fakes a successful export.

import { spawn } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

function hexToRgb(hex) {
  const h = String(hex || '#888888').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

export function buildBlenderScript({ outGlb, buildings = [], characters = [], groundColor = '#4b5563' } = {}) {
  if (!outGlb) throw new Error('outGlb required');
  const lines = [
    'import bpy',
    'bpy.ops.wm.read_factory_settings(use_empty=True)',
    'def mat(name, hex_color):',
    '    m = bpy.data.materials.new(name)',
    '    m.use_nodes = True',
    '    bsdf = m.node_tree.nodes["Principled BSDF"]',
    '    r,g,b,a = hex_color',
    '    bsdf.inputs["Base Color"].default_value = (r,g,b,a)',
    '    return m',
    'def box(name, loc, scale, material):',
    '    bpy.ops.mesh.primitive_cube_add(location=loc)',
    '    ob = bpy.context.active_object',
    '    ob.name = name',
    '    ob.dimensions = scale',
    '    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)',
    '    if material: ob.data.materials.append(material)',
    '    return ob',
    `ground_mat = mat("ground", ${JSON.stringify(hexToRgb(groundColor))})`,
    'bpy.ops.mesh.primitive_plane_add(size=40)',
    'bpy.context.active_object.data.materials.append(ground_mat)',
  ];
  buildings.forEach((b, i) => {
    lines.push(`bm${i} = mat("building${i}", ${JSON.stringify(hexToRgb(b.color || '#4b5563'))})`);
    lines.push(`box("building${i}", (${b.x ?? 0}, ${b.z ?? -4}, ${(b.h ?? 4) / 2}), (${b.w ?? 2}, 2, ${b.h ?? 4}), bm${i})`);
  });
  characters.forEach((c, i) => {
    const x = c.x ?? (i - Math.max(0, characters.length - 1) / 2) * 2.4;
    lines.push(`cm${i} = mat("char${i}", ${JSON.stringify(hexToRgb(c.color || '#4f8cff'))})`);
    lines.push(`skin${i} = mat("skin${i}", ${JSON.stringify(hexToRgb('#ffdbac'))})`);
    lines.push(`box("char${i}_legL", (${x - 0.22}, 0, 0.35), (0.28, 0.28, 0.7), skin${i})`);
    lines.push(`box("char${i}_legR", (${x + 0.22}, 0, 0.35), (0.28, 0.28, 0.7), skin${i})`);
    lines.push(`box("char${i}_torso", (${x}, 0, 1.15), (0.84, 0.55, 0.9), cm${i})`);
    lines.push(`box("char${i}_armL", (${x - 0.68}, 0, 1.15), (0.26, 0.26, 0.8), cm${i})`);
    lines.push(`box("char${i}_armR", (${x + 0.68}, 0, 1.15), (0.26, 0.26, 0.8), cm${i})`);
    lines.push(`box("char${i}_head", (${x}, 0, 1.95), (0.62, 0.62, 0.62), skin${i})`);
  });
  lines.push(
    "bpy.ops.object.camera_add(location=(6, -8, 5))",
    "cam = bpy.context.active_object",
    "cam.data.type = 'ORTHO'",
    "bpy.context.scene.camera = cam",
    "bpy.ops.object.light_add(type='SUN', location=(10, -6, 20))",
    `bpy.ops.export_scene.gltf(filepath=${JSON.stringify(outGlb)}, export_format='GLB')`,
    "print('GLB_EXPORTED')",
  );
  return lines.join('\n') + '\n';
}

// Pure mesh-quality assessment of a Blender mesh report.
export function assessMeshReport({ watertight = null, degenerateFaces = 0, triangleCount = 0, polyBudget = 100_000 } = {}) {
  const reasons = [];
  if (watertight === false) reasons.push('mesh is not watertight (open edges)');
  if (degenerateFaces > 0) reasons.push(`${degenerateFaces} degenerate face(s)`);
  if (triangleCount > polyBudget) reasons.push(`triangle count ${triangleCount} exceeds budget ${polyBudget}`);
  return { ok: reasons.length === 0, reasons };
}

function run(cmd, args, timeoutMs = 300_000) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ spawned: false, error: e.message }); return; }
    let out = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', (c) => { out += c.toString(); });
    child.stderr.on('data', (c) => { out += c.toString(); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ spawned: false, error: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ spawned: true, exitCode: code, outputTail: out.slice(-2000) }); });
  });
}

export async function blenderAvailable(blenderBin = process.env.BLENDER_BIN || 'blender') {
  const r = await run(blenderBin, ['--version'], 10_000);
  return Boolean(r.spawned && r.exitCode === 0);
}

// Generate a GLB from a spec. Without Blender this reports unavailable and
// writes nothing — it never fabricates an export.
export async function generateGlb(spec, outGlb, { blenderBin = process.env.BLENDER_BIN || 'blender' } = {}) {
  if (!(await blenderAvailable(blenderBin))) {
    return { available: false, outGlb, reason: `blender binary not found (${blenderBin}); install Blender or set BLENDER_BIN` };
  }
  const script = buildBlenderScript({ ...spec, outGlb });
  const scriptPath = `${outGlb}.gen.py`;
  await mkdir(dirname(outGlb), { recursive: true });
  await writeFile(scriptPath, script, 'utf8');
  const r = await run(blenderBin, ['--background', '--python', scriptPath], 600_000);
  if (!r.spawned || r.exitCode !== 0 || !r.outputTail.includes('GLB_EXPORTED')) {
    return { available: true, ok: false, outGlb, scriptPath, reason: `blender failed (exit ${r.exitCode}): ${String(r.error || r.outputTail || '').slice(-400)}` };
  }
  return { available: true, ok: true, outGlb, scriptPath };
}
