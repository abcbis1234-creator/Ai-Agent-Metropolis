// Google Search grounding adapter for DeepResearcher.
//
// This is a SEARCH integration, not a model-provider route: Gemini is used
// only as Google's search/grounding endpoint (generateContent with the
// google_search tool), and the returned source URLs flow through the same
// allowlist + filtration pipeline as DuckDuckGo/Bing results. Task routing
// to Gemini as an LLM provider stays disabled (see lib/model-router.mjs).
//
// Opt-in only: enabled by DeepResearcher when GOOGLE_SEARCH_GROUNDING=1
// (or options.googleGrounding) AND GEMINI_API_KEY is present. Quotas/costs
// for grounding depend on model + account tier — check before enabling.
// The older Custom Search JSON API is closed to new customers (scheduled
// discontinuation 2027-01-01), so this intentionally does NOT use it.

const DEFAULT_MODEL = 'gemini-2.5-flash';

// Gemini API returned grounding chunks → deduped [{url, title}] links.
export function parseGroundingLinks(apiJson) {
  const chunks = apiJson?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const links = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const web = chunk?.web;
    if (!web?.uri || seen.has(web.uri)) continue;
    seen.add(web.uri);
    links.push({ url: web.uri, title: typeof web.title === 'string' && web.title ? web.title : web.uri });
  }
  return links;
}

export function createGoogleGroundingProvider({
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_GROUNDING_MODEL || process.env.GEMINI_MODEL || DEFAULT_MODEL,
  baseUrl = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta',
  fetchFn = globalThis.fetch,
} = {}) {
  return {
    name: 'google-grounding',
    type: 'google-grounding',
    async search(query, { signal } = {}) {
      if (!apiKey) throw new Error('google-grounding: GEMINI_API_KEY is not configured');
      const res = await fetchFn(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: String(query ?? '') }] }],
          tools: [{ google_search: {} }],
        }),
        signal,
      });
      if (!res.ok) throw new Error(`google-grounding ${res.status}: ${await res.text()}`);
      return parseGroundingLinks(await res.json());
    },
  };
}
