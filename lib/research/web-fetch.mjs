import { safeFetchText } from '../security.mjs';

const TEXT_TYPES = new Set([
  'text/html', 'text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'application/xml', 'application/rss+xml', 'application/atom+xml',
]);

const MAX_BYTES = 50_000;

function contentTypeIsText(contentType) {
  if (!contentType) return false;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (TEXT_TYPES.has(mime)) return true;
  if (mime.startsWith('text/')) return true;
  return false;
}

export async function fetchWebContent(url, { signal, maxBytes = MAX_BYTES, requireText = true } = {}) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return { url, ok: false, error: 'url must be http(s)', fetchedAt: new Date().toISOString() };
  }

  let raw;
  try {
    raw = await safeFetchText(url, { signal, maxBytes });
  } catch (e) {
    return { url, ok: false, error: e.message, fetchedAt: new Date().toISOString() };
  }

  return { url, ok: true, content: raw, fetchedAt: new Date().toISOString(), length: raw.length };
}

export function isTextContent(contentType) {
  return contentTypeIsText(contentType);
}

export { MAX_BYTES };
