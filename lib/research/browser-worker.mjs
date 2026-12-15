// Stub browser worker (Roadmap Phase 3, contract-first slice).
//
// Satisfies the browser-worker contract in lib/contracts.mjs WITHOUT a
// real browser: no Chromium/Playwright download (API-only, zero-install
// constraint). fetchPage runs the same policy pipeline a real isolated
// browser worker must enforce per request — scheme allowlist, domain
// allowlist, private/link-local/metadata destination rejection, bounded
// fetch via the DNS-pinned fetcher — and returns a structured evidence
// bundle. A future Playwright-backed worker implements this same surface
// (plus JS rendering) behind the identical policy checks; nothing in the
// orchestrator needs to change.
//
// This stub does NOT render JavaScript. It exists to prove the contract,
// policy enforcement, and evidence shape with tests.

import { fetchWebContent, MAX_BYTES } from './web-fetch.mjs';
import { validateBrowserWorker } from '../contracts.mjs';

function denied(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); }
  catch { return ''; }
}

function isPrivateOrLocalHost(host) {
  if (!host || host === 'localhost' || host.endsWith('.local')) return true;
  if (host === '::1' || host.startsWith('fe80:')) return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

// Default-deny URL policy, re-checked on EVERY fetchPage call (no session
// state is trusted between requests). Returns null when allowed, else an
// Error with a stable .code.
export function checkBrowserUrlPolicy(url, allowlist = []) {
  let parsed;
  try { parsed = new URL(url); }
  catch { return denied('BROWSER_URL_INVALID', `invalid URL: ${url}`); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return denied('BROWSER_SCHEME_DENIED', `scheme denied: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    return denied('BROWSER_URL_DENIED', 'URLs with embedded credentials are denied');
  }
  const host = hostOf(url);
  if (isPrivateOrLocalHost(host)) {
    return denied('BROWSER_DESTINATION_DENIED', `private/local destination denied: ${host}`);
  }
  const allowed = (allowlist ?? []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  if (allowed.length === 0) {
    return denied('BROWSER_NOT_ALLOWLISTED', 'no allowlist configured (default-deny)');
  }
  const ok = allowed.some((h) => host === h || host.endsWith(`.${h}`));
  if (!ok) return denied('BROWSER_NOT_ALLOWLISTED', `host not allowlisted: ${host}`);
  return null;
}

function extractTitle(html) {
  const m = String(html ?? '').match(/<title[^>]*>([^<]*)<\/title>/i);
  return m ? m[1].trim() : '';
}

function extractLinks(html, baseUrl) {
  const links = [];
  const seen = new Set();
  const re = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html ?? ''))) !== null && links.length < 50) {
    let href;
    try { href = new URL(m[1], baseUrl).href; } catch { continue; }
    if (!/^https?:/.test(href) || seen.has(href)) continue;
    seen.add(href);
    links.push({ url: href, title: m[2].replace(/<[^>]*>/g, '').trim() });
  }
  return links;
}

function htmlToText(html) {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Stub worker factory. fetchFn is the fetcher seam (tests inject a stub;
// production default is the allowlist/DNS-pinned fetchWebContent — note
// the browser policy above runs BEFORE it, and the fetcher re-checks).
export function createStubBrowserWorker({ allowlist, fetchFn = fetchWebContent } = {}) {
  let closed = false;
  const worker = {
    name: 'stub-browser-worker',
    via: 'stub-fetcher',
    async fetchPage(url, { signal, maxBytes = MAX_BYTES } = {}) {
      if (closed) throw denied('BROWSER_WORKER_CLOSED', 'browser worker is closed');
      const policyError = checkBrowserUrlPolicy(url, allowlist);
      if (policyError) throw policyError;
      const page = await fetchFn(url, { signal, maxBytes });
      if (!page.ok) throw denied('BROWSER_FETCH_FAILED', page.error || `fetch failed for ${url}`);
      const html = String(page.content ?? '');
      return {
        url: page.url || url,
        title: extractTitle(html),
        text: htmlToText(html).slice(0, 20000),
        links: extractLinks(html, page.url || url),
        retrievedAt: new Date().toISOString(),
        via: 'stub-fetcher',
      };
    },
    async search() {
      throw denied('BROWSER_SEARCH_UNSUPPORTED', 'stub worker has no search; use a search provider');
    },
    async close() { closed = true; },
  };
  const verdict = validateBrowserWorker(worker);
  if (!verdict.ok) throw new TypeError(`invalid browser worker contract: ${verdict.errors.join('; ')}`);
  return worker;
}
