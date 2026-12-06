/**
 * Deep Research Agent for Metropolis
 * Autonomous multi-step web research with iterative refinement
 */

import { fetchWebContent, isTextContent, MAX_BYTES } from './web-fetch.mjs';
import { filterWebContent, filterBatch } from './filtration.mjs';
import { external_http } from '../tools.mjs';
import { Store } from '../store.mjs';

const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_MAX_PAGES_PER_ITERATION = 5;
const DEFAULT_DEPTH = 3;

export class DeepResearcher {
  constructor(options = {}) {
    this.store = options.store;
    this.maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    this.maxPagesPerIteration = options.maxPagesPerIteration ?? DEFAULT_MAX_PAGES_PER_ITERATION;
    this.maxDepth = options.maxDepth ?? DEFAULT_DEPTH;
    this.allowlist = (process.env.EXTERNAL_HTTP_ALLOWLIST ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    this.searchProviders = options.searchProviders ?? [
      { name: 'duckduckgo', url: 'https://html.duckduckgo.com/html/?q=' },
      { name: 'bing', url: 'https://www.bing.com/search?q=' },
    ];
    this.visitedUrls = new Set();
    this.findings = [];
    this.iteration = 0;
  }

  async research(topic, options = {}) {
    const {
      initialQueries = [topic],
      depth = this.maxDepth,
      onProgress = () => {},
      signal = AbortSignal.none,
    } = options;

    this.visitedUrls.clear();
    this.findings = [];
    this.iteration = 0;

    let queries = initialQueries;

    for (this.iteration = 0; this.iteration < this.maxIterations; this.iteration++) {
      if (signal.aborted) break;

      onProgress({ iteration: this.iteration + 1, maxIterations: this.maxIterations, queries, findingsCount: this.findings.length });

      const results = await this._searchIteration(queries, depth, signal);
      if (results.length === 0) break;

      const filtered = filterBatch(results);
      const credible = filtered.filter(r => r.ok && r.credibility === 'high');

      for (const page of credible) {
        if (!this.visitedUrls.has(page.url)) {
          this.visitedUrls.add(page.url);
          this.findings.push({
            url: page.url,
            title: page.title,
            snippet: page.snippet,
            content: page.content?.slice(0, 5000),
            credibility: page.credibility,
            iteration: this.iteration,
            timestamp: Date.now(),
          });
        }
      }

      if (this.iteration < this.maxIterations - 1) {
        queries = this._generateFollowUpQueries(credible, topic);
        if (queries.length === 0) break;
      }
    }

    const synthesis = await this._synthesize(topic, signal);
    return {
      topic,
      iterations: this.iteration + 1,
      pagesVisited: this.visitedUrls.size,
      findings: this.findings,
      synthesis,
      timestamp: Date.now(),
    };
  }

  async _searchIteration(queries, depth, signal) {
    const allResults = [];

    for (const query of queries.slice(0, this.maxPagesPerIteration)) {
      if (signal.aborted) break;

      for (const provider of this.searchProviders) {
        try {
          const searchUrl = provider.url + encodeURIComponent(query);
          const fetched = await fetchWebContent(searchUrl, { signal, maxBytes: MAX_BYTES });
          if (!fetched.ok || !fetched.content) continue;

          const links = this._extractLinks(fetched.content, searchUrl);
          for (const link of links.slice(0, this.maxPagesPerIteration)) {
            if (this.visitedUrls.has(link.url) || !this._isAllowed(link.url)) continue;
            try {
              const page = await fetchWebContent(link.url, { signal, maxBytes: MAX_BYTES });
              if (page.ok && page.content && isTextContent(page.contentType)) {
                allResults.push({
                  url: link.url,
                  title: link.title || this._extractTitle(page.content),
                  snippet: page.content.slice(0, 500),
                  content: page.content,
                  contentType: page.contentType,
                });
              }
            } catch {
              // Skip failed fetches
            }
          }
        } catch {
          // Skip failed searches
        }
      }
    }

    return allResults;
  }

  _extractLinks(html, baseUrl) {
    const links = [];
    const base = new URL(baseUrl);
    const regex = /<a\s+(?:[^>]*?\s)?href=(["'])(.*?)\1[^>]*>(.*?)<\/a>/gi;
    let match;
    while ((match = regex.exec(html)) !== null && links.length < 20) {
      try {
        const url = new URL(match[2], base.origin).href;
        const title = match[3].replace(/<[^>]*>/g, '').trim();
        if (title && url.startsWith('http')) links.push({ url, title });
      } catch {}
    }
    return links;
  }

  _extractTitle(html) {
    const match = /<title[^>]*>(.*?)<\/title>/i.exec(html);
    return match ? match[1].trim() : 'Untitled';
  }

  _isAllowed(url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === 'localhost' || host === '::1' || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return false;
      if (this.allowlist.length === 0) return false;
      return this.allowlist.some(a => host === a || host.endsWith(`.${a}`));
    } catch {
      return false;
    }
  }

  _generateFollowUpQueries(results, originalTopic) {
    const keywords = new Set();
    for (const r of results) {
      const words = (r.title + ' ' + r.snippet).toLowerCase().match(/\b[a-z]{4,}\b/g) || [];
      for (const w of words) keywords.add(w);
    }
    const topicWords = originalTopic.toLowerCase().match(/\b[a-z]{4,}\b/g) || [];
    const queries = [];
    for (const kw of keywords) {
      if (!topicWords.includes(kw) && queries.length < 5) {
        queries.push(`${originalTopic} ${kw}`);
      }
    }
    return queries;
  }

  async _synthesize(topic, signal) {
    const context = this.findings.map(f => `[${f.url}] ${f.title}: ${f.snippet}`).join('\n\n');
    const prompt = `Synthesize a comprehensive research report on "${topic}" based on these findings:\n\n${context}\n\nProvide: executive summary, key findings with citations, gaps, and recommended next steps.`;

    try {
      const { chatStreamWithFallback } = await import('../llm.mjs');
      let response = '';
      for await (const chunk of chatStreamWithFallback([{ role: 'user', content: prompt }], { signal })) {
        if (chunk.type === 'delta') response += chunk.delta;
      }
      return response;
    } catch {
      return `Research completed on "${topic}". ${this.findings.length} credible sources found across ${this.iteration + 1} iterations. Manual synthesis required.`;
    }
  }

  async saveToStore(runId) {
    if (!this.store) return;
    await this.store.set(`research:${runId}`, {
      topic: this.findings[0]?.topic,
      findings: this.findings,
      synthesis: this.synthesis,
      iterations: this.iteration + 1,
      pagesVisited: this.visitedUrls.size,
      createdAt: Date.now(),
    });
  }
}

export async function deepResearch(topic, options = {}) {
  const researcher = new DeepResearcher(options);
  return researcher.research(topic, options);
}