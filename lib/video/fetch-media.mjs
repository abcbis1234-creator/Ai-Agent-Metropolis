// Safe media downloader for video assets.
// Routes every remote media fetch through pinned, redirect-safe egress:
// DNS resolution is pinned to the resolved address (no rebind), redirects are
// rejected, content type is validated, and a byte cap prevents bombs.
// FFmpeg never sees a raw URL — it reads a validated local temp file instead.

import { resolveSafeTarget } from '../security.mjs';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import https from 'node:https';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MEDIA_CACHE = join(ROOT, 'data', 'media-cache');

const DEFAULT_MAX_BYTES = 200 * 1024 * 1024; // 200 MB cap for media assets
const DEFAULT_TIMEOUT_MS = 60_000;

const ALLOWED_CONTENT_TYPES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/x-msvideo',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/webm',
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp',
]);

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function mimeOf(contentType) {
  return String(contentType ?? '').split(';')[0].trim().toLowerCase();
}

export async function downloadMedia(url, { maxBytes = DEFAULT_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  const target = await resolveSafeTarget(url);

  const address = target.addresses[0];
  const transport = target.protocol === 'https:' ? https : http;
  const defaultPort = target.protocol === 'https:' ? 443 : 80;
  const hostHeader = target.port === defaultPort ? target.hostname : `${target.hostname}:${target.port}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => { if (settled) return; settled = true; reject(err); };
    const done = (result) => { if (settled) return; settled = true; resolve(result); };

    const req = transport.request({
      protocol: target.protocol,
      hostname: address.address,
      family: address.family,
      port: target.port,
      path: `${target.url.pathname}${target.url.search}`,
      method: 'GET',
      headers: {
        Host: hostHeader,
        'User-Agent': 'AgentVillage/3',
        Accept: '*/*',
      },
      servername: target.protocol === 'https:' ? target.hostname : undefined,
      signal,
    }, (res) => {
      // Reject redirects — an allowed host cannot pivot elsewhere.
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.destroy();
        return fail(new Error(`redirect blocked (${res.statusCode})`));
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return fail(new Error(`http ${res.statusCode}`));
      }

      // Validate content type before accepting any bytes.
      const mime = mimeOf(res.headers['content-type']);
      if (!ALLOWED_CONTENT_TYPES.has(mime)) {
        res.resume();
        return fail(new Error(`unsupported content type: ${mime}`));
      }

      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) { res.destroy(); fail(new Error('response too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', async () => {
        try {
          const buf = Buffer.concat(chunks);
          const hash = sha256Buffer(buf);
          await mkdir(MEDIA_CACHE, { recursive: true });
          const localPath = join(MEDIA_CACHE, `${hash}.bin`);
          await writeFile(localPath, buf);
          done({ localPath, size: buf.length, contentType: mime, sha256: hash, sourceUrl: url });
        } catch (err) { fail(err); }
      });
      res.on('error', fail);
    });

    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', fail);
    req.end();
  });
}

export async function removeMedia(localPath) {
  try { await rm(localPath); } catch { /* best effort */ }
}

export { MEDIA_CACHE };
