// glTF-Validator integration (research §4.5 — "Add at import").
// Validates GLB/glTF files structurally before they enter the render pipeline.
// Saves a validator report with the asset hash. A passing file can still
// animate badly — warnings are flagged for human review, not silently dropped.

import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_REPORT_DIR = join(ROOT, 'data', 'gltf-reports');

const GLTF_MAGIC = 'glTF';
const GLTF_VERSION = 2;

export function validateGlbStructure(buf) {
  const errors = [];
  const warnings = [];

  if (buf.length < 12) {
    errors.push('file too small to contain a glTF header');
    return { valid: false, errors, warnings, version: null };
  }

  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic !== GLTF_MAGIC) {
    errors.push(`invalid magic: expected 'glTF', got '${magic}'`);
    return { valid: false, errors, warnings, version: null };
  }

  const version = buf.readUInt32LE(4);
  if (version !== GLTF_VERSION) {
    errors.push(`unsupported glTF version: ${version} (expected 2)`);
  }

  const totalLength = buf.readUInt32LE(8);
  if (totalLength !== buf.length) {
    errors.push(`length mismatch: header says ${totalLength}, actual ${buf.length}`);
  }

  // Walk chunks
  let off = 12;
  let jsonChunk = null;
  let binChunk = null;
  let chunkIndex = 0;
  while (off + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(off);
    const chunkType = buf.subarray(off + 4, off + 8).toString('ascii');
    const chunkData = buf.subarray(off + 8, off + 8 + chunkLen);

    if (chunkType === 'JSON') {
      // Strip trailing null padding before parsing.
      let end = chunkData.length;
      while (end > 0 && chunkData[end - 1] === 0) end--;
      const jsonText = chunkData.subarray(0, end).toString('utf8');
      try {
        jsonChunk = JSON.parse(jsonText);
      } catch (e) {
        errors.push(`JSON chunk is not valid JSON: ${e.message}`);
      }
    } else if (chunkType === 'BIN\0') {
      binChunk = chunkData;
    } else {
      warnings.push(`unknown chunk type '${chunkType}' at index ${chunkIndex}`);
    }

    off += 8 + chunkLen;
    chunkIndex++;
  }

  if (off !== buf.length) {
    errors.push('trailing bytes after last chunk');
  }

  if (!jsonChunk) {
    errors.push('no JSON chunk found');
    return { valid: errors.length === 0, errors, warnings, version };
  }

  // Validate glTF JSON structure
  if (!jsonChunk.asset) {
    errors.push('missing asset object');
  } else if (!jsonChunk.asset.version) {
    warnings.push('missing asset.version');
  }

  if (!Array.isArray(jsonChunk.scenes) || jsonChunk.scenes.length === 0) {
    errors.push('no scenes defined');
  }

  if (!Array.isArray(jsonChunk.nodes) || jsonChunk.nodes.length === 0) {
    warnings.push('no nodes defined — file may be empty');
  }

  if (!Array.isArray(jsonChunk.meshes) || jsonChunk.meshes.length === 0) {
    warnings.push('no meshes defined — nothing to render');
  }

  // Validate accessors reference valid bufferViews
  const bufferViewCount = (jsonChunk.bufferViews ?? []).length;
  const accessorCount = (jsonChunk.accessors ?? []).length;
  for (const [i, acc] of (jsonChunk.accessors ?? []).entries()) {
    if (acc.bufferView != null && (acc.bufferView < 0 || acc.bufferView >= bufferViewCount)) {
      errors.push(`accessor[${i}] references invalid bufferView ${acc.bufferView}`);
    }
  }

  // Validate bufferViews reference valid buffers
  const bufferCount = (jsonChunk.buffers ?? []).length;
  for (const [i, bv] of (jsonChunk.bufferViews ?? []).entries()) {
    if (bv.buffer < 0 || bv.buffer >= bufferCount) {
      errors.push(`bufferView[${i}] references invalid buffer ${bv.buffer}`);
    }
  }

  // Warn about unused buffers
  const usedBufferViews = new Set((jsonChunk.accessors ?? []).map((a) => a.bufferView).filter((v) => v != null));
  for (const [i, bv] of (jsonChunk.bufferViews ?? []).entries()) {
    if (!usedBufferViews.has(i)) {
      warnings.push(`bufferView[${i}] is not referenced by any accessor`);
    }
  }

  const valid = errors.length === 0;
  return { valid, errors, warnings, version, sceneCount: jsonChunk.scenes?.length, nodeCount: jsonChunk.nodes?.length, meshCount: jsonChunk.meshes?.length, accessorCount, bufferViewCount, bufferCount };
}

export function glbHash(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export class GlbValidator {
  constructor(reportDir = DEFAULT_REPORT_DIR) {
    this.reportDir = reportDir;
  }

  async validateFile(filePath) {
    const buf = await readFile(filePath);
    return this.validateBuffer(buf, basename(filePath));
  }

  async validateBuffer(buf, label = 'unnamed.glb') {
    const result = validateGlbStructure(buf);
    result.hash = glbHash(buf);
    result.label = label;
    result.size = buf.length;
    result.validatedAt = new Date().toISOString();

    // Save report
    await mkdir(this.reportDir, { recursive: true });
    const reportPath = join(this.reportDir, `${result.hash}.json`);
    await writeFile(reportPath, JSON.stringify(result, null, 2), 'utf8');
    result.reportPath = reportPath;

    return result;
  }

  isApproved(result) {
    // Approved = structurally valid. Warnings don't block but should be reviewed.
    return result.valid;
  }

  needsReview(result) {
    return result.warnings.length > 0;
  }
}

export const glbValidator = new GlbValidator();
