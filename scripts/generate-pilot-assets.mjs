import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = join(process.cwd(), 'assets', 'models');
mkdirSync(OUT, { recursive: true });

function buildGlb({ positions, indices, baseColor = [0.31, 0.55, 0.8, 1.0] }) {
  const magic = Buffer.from('glTF');
  const version = Buffer.alloc(4); version.writeUInt32LE(2, 0);

  const posBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const idxBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
  const binBuf = Buffer.concat([posBytes, idxBytes]);

  const json = {
    asset: { version: '2.0', generator: 'pilot-asset-generator' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [0, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0, mode: 4 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: baseColor } }],
    buffers: [{ byteLength: binBuf.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', max: [0.3, 0.3, 0.3], min: [-0.3, -0.3, -0.3] },
      { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
    ],
  };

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

  return Buffer.concat([header, chunk0, jsonPadded, chunk1, binPadded]);
}

// Tavi - courier body (box)
const taviPos = new Float32Array([
  -0.15, -0.45, -0.2,  0.15, -0.45, -0.2,  0.15,  0.45, -0.2, -0.15,  0.45, -0.2,
  -0.15, -0.45,  0.2,  0.15, -0.45,  0.2,  0.15,  0.45,  0.2, -0.15,  0.45,  0.2,
]);
const taviIdx = new Uint16Array([0,1,2,3, 4,5,6,7, 0,4, 1,5, 2,6, 3,7]);
writeFileSync(join(OUT, 'tavi-v1.glb'), buildGlb({ positions: taviPos, indices: taviIdx, baseColor: [0.31, 0.55, 0.8, 1.0] }));

// Bot - repair bot (smaller box)
const botPos = new Float32Array([
  -0.1, -0.35, -0.15,  0.1, -0.35, -0.15,  0.1,  0.35, -0.15, -0.1,  0.35, -0.15,
  -0.1, -0.35,  0.15,  0.1, -0.35,  0.15,  0.1,  0.35,  0.15, -0.1,  0.35,  0.15,
]);
writeFileSync(join(OUT, 'bot-v1.glb'), buildGlb({ positions: botPos, indices: taviIdx, baseColor: [1.0, 0.87, 0.67, 1.0] }));

// Envelope (flat box)
const envPos = new Float32Array([
  -0.08, -0.05, -0.02,  0.08, -0.05, -0.02,  0.08,  0.05, -0.02, -0.08,  0.05, -0.02,
  -0.08, -0.05,  0.02,  0.08, -0.05,  0.02,  0.08,  0.05,  0.02, -0.08,  0.05,  0.02,
]);
writeFileSync(join(OUT, 'envelope-v1.glb'), buildGlb({ positions: envPos, indices: taviIdx, baseColor: [0.9, 0.9, 0.95, 1.0] }));

// Locker 17 (tall box)
const lockPos = new Float32Array([
  -0.25, -1.0, -0.3,  0.25, -1.0, -0.3,  0.25,  1.0, -0.3, -0.25,  1.0, -0.3,
  -0.25, -1.0,  0.3,  0.25, -1.0,  0.3,  0.25,  1.0,  0.3, -0.25,  1.0,  0.3,
]);
writeFileSync(join(OUT, 'locker-17-v1.glb'), buildGlb({ positions: lockPos, indices: taviIdx, baseColor: [0.22, 0.26, 0.31, 1.0] }));

console.log('GLB models written to', OUT);
const fs = require('node:fs');
for (const f of fs.readdirSync(OUT)) {
  console.log('  ', f, fs.statSync(join(OUT, f)).size, 'bytes');
}
