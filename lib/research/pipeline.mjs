import { fetchWebContent } from './web-fetch.mjs';
import { filterWebContent } from './filtration.mjs';

/**
 * Research a URL: fetch content then apply reliability filtration.
 * Returns { url, ok, content, reliability: { pass, score, reason, credibility, quality, sensationalism } }.
 * When filtration fails, content is still returned but flagged via reliability.pass === false
 * so the caller can decide whether to use, annotate, or discard it.
 */
export async function researchWeb(url, { signal, maxBytes = 50_000 } = {}) {
  const fetched = await fetchWebContent(url, { signal, maxBytes });

  if (!fetched.ok) {
    return {
      url,
      ok: false,
      error: fetched.error,
      reliability: { pass: false, score: 0, reason: fetched.error || 'fetch failed' },
      fetchedAt: new Date().toISOString(),
    };
  }

  const filtered = filterWebContent({ ...fetched, ok: true });

  return {
    url,
    ok: true,
    content: filtered.ok ? fetched.content : '',
    reliability: {
      pass: filtered.pass,
      score: filtered.score,
      reason: filtered.reason,
      credibility: filtered.credibility,
      quality: filtered.quality,
      sensationalism: filtered.sensationalism,
    },
    length: fetched.length,
    fetchedAt: new Date().toISOString(),
  };
}

export { researchWeb as research };
