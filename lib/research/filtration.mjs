const RELIABLE_TLDS = new Set(['gov', 'edu', 'ac.uk', 'gc.ca', 'gov.au', 'gov.uk']);

const KNOWN_RELIABLE_DOMAINS = new Set([
  'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com', 'washingtonpost.com',
  'theguardian.com', 'wsj.com', 'bloomberg.com', 'ft.com', 'economist.com',
  'wikipedia.org', 'mozilla.org', 'developer.mozilla.org',
  'nasa.gov', 'nih.gov', 'cdc.gov', 'who.int', 'europa.eu',
]);

const SENSATIONAL_PATTERNS = [
  /\b(shocking|miracle|cure\s+for|doctors\s+hate|they\s+don't\s+want\s+you\s+to\s+know)\b/i,
  /\b(breaking|urgent|immediate|act\s+now|limited\s+time)\b/i,
  /\b(conspiracy|cover.?up|hidden\s+truth|secret\s+that)\b/i,
  /\b(100%\s+(guaranteed|effective|safe|natural))\b/i,
];

const DATE_PATTERNS = [
  /\b(19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/,
  /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i,
  /\b\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/i,
];

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); }
  catch { return ''; }
}

function tldOf(host) {
  const parts = host.split('.');
  if (parts.length < 2) return '';
  const lastTwo = parts.slice(-2).join('.');
  if (RELIABLE_TLDS.has(lastTwo)) return lastTwo;
  const last = parts[parts.length - 1];
  return RELIABLE_TLDS.has(last) ? last : '';
}

function credibilityScore(host) {
  if (KNOWN_RELIABLE_DOMAINS.has(host)) return 1.0;
  const tld = tldOf(host);
  if (tld === 'gov' || tld === 'edu') return 0.9;
  if (RELIABLE_TLDS.has(tld)) return 0.85;
  return 0.4;
}

function contentQualityScore(content) {
  const text = String(content ?? '');
  let score = 0.3; // base for having content
  if (text.length > 500) score += 0.2;
  if (text.length > 2000) score += 0.1;

  let dateFound = false;
  for (const re of DATE_PATTERNS) { if (re.test(text)) { dateFound = true; break; } }
  if (dateFound) score += 0.2;

  if (/\b(according\s+to|sources?|report|study|data|research)\b/i.test(text)) score += 0.1;
  if (/\b(author|by\s+|written\s+by|published)\b/i.test(text)) score += 0.1;

  return Math.min(score, 1.0);
}

function sensationalismPenalty(content) {
  const text = String(content ?? '');
  let hits = 0;
  for (const re of SENSATIONAL_PATTERNS) if (re.test(text)) hits++;
  return Math.min(hits * 0.15, 0.6);
}

export function filterWebContent(result) {
  const { url, content, ok, error } = result;
  const reasons = [];
  let score = 0;

  if (!ok) {
    return { url, ok: false, pass: false, score: 0, reason: error || 'fetch failed', filteredAt: new Date().toISOString() };
  }

  const host = domainOf(url);
  const cred = credibilityScore(host);
  const quality = contentQualityScore(content);
  const sensational = sensationalismPenalty(content);

  score = cred * 0.4 + quality * 0.4 + (1 - sensational) * 0.2;

  if (cred < 0.5) reasons.push(`low-credibility domain: ${host}`);
  if (quality < 0.5) reasons.push('thin or unstructured content');
  if (sensational > 0.3) reasons.push('sensationalist language detected');

  const pass = score >= 0.5 && reasons.length === 0;

  return {
    url, ok: true, pass, score: Number(score.toFixed(3)),
    credibility: Number(cred.toFixed(3)),
    quality: Number(quality.toFixed(3)),
    sensationalism: Number(sensational.toFixed(3)),
    reason: reasons.length ? reasons.join('; ') : 'pass',
    filteredAt: new Date().toISOString(),
  };
}

export function filterBatch(results) {
  return results.map((r) => filterWebContent(r));
}

export { RELIABLE_TLDS, KNOWN_RELIABLE_DOMAINS, SENSATIONAL_PATTERNS };
