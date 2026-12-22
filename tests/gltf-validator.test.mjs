import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGlbStructure, glbHash, glbValidator } from '../lib/studio/gltf-validator.mjs';

test('gltf-validator: valid minimal GLB passes', () => {
  // Build a minimal valid GLB (quad mesh, same as export-glb.mjs)
  const magic = Buffer.from('glTF');
  const version = Buffer.alloc(4); version.writeUInt32LE(2, 0);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    materials: [],
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
  };
  const positions = new Float32Array([-0.3, -0.45, 0, 0.3, -0.45, 0, 0.3, 0.45, 0, -0.3, 0.45, 0]);
  const indices = new Uint16Array([0, 1, 2, 3]);
  const posBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const idxBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
  const binBuf = Buffer.concat([posBytes, idxBytes]);
  json.buffers[0].byteLength = binBuf.length;
  json.accessors = [
    { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', max: [0.3, 0.45, 0], min: [-0.3, -0.45, 0] },
    { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
  ];
  json.bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
    { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length, target: 34963 },
  ];
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonPadded = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad)]);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binPadded = Buffer.concat([binBuf, Buffer.alloc(binPad)]);
  const totalLength = 12 + (8 + jsonPadded.length) + (8 + binPadded.length);
  const header = Buffer.alloc(12);
  magic.copy(header, 0);
  version.copy(header, 4);
  header.writeUInt32LE(totalLength, 8);
  const chunk0 = Buffer.alloc(8);
  chunk0.writeUInt32LE(jsonPadded.length, 0);
  chunk0.writeUInt32LE(0x4E4F534A, 4);
  const chunk1 = Buffer.alloc(8);
  chunk1.writeUInt32LE(binPadded.length, 0);
  chunk1.writeUInt32LE(0x004E4942, 4);
  const glb = Buffer.concat([header, chunk0, jsonPadded, chunk1, binPadded]);

  const result = validateGlbStructure(glb);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.version, 2);
});

test('gltf-validator: bad magic fails', () => {
  const buf = Buffer.alloc(12);
  buf.write('XXXX', 0, 'ascii');
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(12, 8);
  const result = validateGlbStructure(buf);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('magic')));
});

test('gltf-validator: length mismatch fails', () => {
  const buf = Buffer.alloc(20);
  buf.write('glTF', 0, 'ascii');
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(999, 8);
  const result = validateGlbStructure(buf);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('length')));
});

test('gltf-validator: missing scenes fails', () => {
  const buf = Buffer.from('{"asset":{"version":"2.0"}}');
  const result = validateGlbStructure(buf);
  // Not a valid GLB (no header) — structure check fails early
  assert.equal(result.valid, false);
});

test('gltf-validator: glbHash deterministic', () => {
  const buf = Buffer.from('hello gltf');
  assert.equal(glbHash(buf), glbHash(buf));
  assert.notEqual(glbHash(buf), glbHash(Buffer.from('different')));
});

test('gltf-validator: glbValidator instance', () => {
  assert.ok(glbValidator);
  assert.equal(typeof glbValidator.validateBuffer, 'function');
  assert.equal(typeof glbValidator.isApproved, 'function');
  assert.equal(typeof glbValidator.needsReview, 'function');
});
