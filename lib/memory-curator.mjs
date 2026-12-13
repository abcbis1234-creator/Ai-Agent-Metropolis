import { cosine } from './memory.mjs';
import { extractJson } from './json.mjs';

export const CURATION_TYPES = {
  CONTRADICTION: 'contradiction',
  STALENESS: 'staleness',
  DUPLICATION: 'duplication',
  ORPHANED: 'orphaned',
};

export class MemoryCurator {
  constructor(store, opts = {}) {
    this.store = store;
    this.stalenessThresholdDays = opts.stalenessThresholdDays ?? 30;
    this.contradictionThreshold = opts.contradictionThreshold ?? 0.85;
    this.similarityThreshold = opts.similarityThreshold ?? 0.92;
  }

  async curate({ user = 'anon', llm, provider, dryRun = true } = {}) {
    const memories = this.store.listMemories(user, { validateIntegrity: false });
    const active = memories.filter((m) => !m.supersededBy);

    const findings = [];

    findings.push(...await this._detectContradictions(active));
    findings.push(...this._detectStaleness(active));
    findings.push(...this._detectDuplications(active));
    findings.push(...this._detectOrphans(active, memories));

    if (llm && findings.length > 0) {
      const synthesized = await this._synthesizeWithLLM(findings, active, { llm, provider });
      return { findings, synthesized, dryRun };
    }

    return { findings, synthesized: null, dryRun };
  }

  _detectContradictions(memories) {
    const findings = [];
    for (let i = 0; i < memories.length; i++) {
      for (let j = i + 1; j < memories.length; j++) {
        const a = memories[i];
        const b = memories[j];
        if (!a.vec || !b.vec) continue;
        const sim = cosine(a.vec, b.vec);
        if (sim > this.contradictionThreshold) {
          const conflict = this._classifyConflict(a, b);
          if (conflict) {
            findings.push({
              type: CURATION_TYPES.CONTRADICTION,
              severity: conflict.severity,
              memoryIds: [a.id, b.id],
              evidence: conflict.evidence,
              suggestion: conflict.suggestion,
              similarity: sim,
            });
          }
        }
      }
    }
    return findings;
  }

  _classifyConflict(a, b) {
    const textA = a.text.toLowerCase();
    const textB = b.text.toLowerCase();
    if ((textA.includes('pending') && textB.includes('complete')) ||
        (textA.includes('open') && textB.includes('closed')) ||
        (textA.includes('true') && textB.includes('false')) ||
        (textA.includes('yes') && textB.includes('no'))) {
      return {
        severity: 'high',
        evidence: `Contradictory status detected: "${a.text}" vs "${b.text}"`,
        suggestion: 'Verify current state and supersede the outdated memory.',
      };
    }
    if ((textA.includes('pending') || textA.includes('migration')) &&
        (textB.includes('complete') || textB.includes('closed'))) {
      return {
        severity: 'high',
        evidence: `Status mismatch: "${a.text}" contradicts "${b.text}"`,
        suggestion: 'Check latest source and mark stale memory as superseded.',
      };
    }
    return null;
  }

  _detectStaleness(memories) {
    const findings = [];
    const now = Date.now();
    const thresholdMs = this.stalenessThresholdDays * 86400000;
    for (const m of memories) {
      const age = now - (m.lastAccessedAt ?? m.createdAt ?? 0);
      if (age > thresholdMs && (m.accessCount ?? 0) === 0) {
        findings.push({
          type: CURATION_TYPES.STALENESS,
          severity: 'low',
          memoryIds: [m.id],
          evidence: `Memory not accessed in ${Math.round(age / 86400000)} days, created ${new Date(m.createdAt).toISOString()}`,
          suggestion: 'Consider archiving or superseding if no longer relevant.',
        });
      }
    }
    return findings;
  }

  _detectDuplications(memories) {
    const findings = [];
    for (let i = 0; i < memories.length; i++) {
      for (let j = i + 1; j < memories.length; j++) {
        const a = memories[i];
        const b = memories[j];
        if (!a.vec || !b.vec) continue;
        const sim = cosine(a.vec, b.vec);
        if (sim > this.similarityThreshold && a.text.length > 20 && b.text.length > 20) {
          findings.push({
            type: CURATION_TYPES.DUPLICATION,
            severity: 'medium',
            memoryIds: [a.id, b.id],
            evidence: `Near-duplicate memories (similarity ${sim.toFixed(2)}): "${a.text.slice(0, 80)}" vs "${b.text.slice(0, 80)}"`,
            suggestion: 'Keep the more specific or recently accessed; supersede the other.',
          });
        }
      }
    }
    return findings;
  }

  _detectOrphans(active, all) {
    const findings = [];
    const supersededIds = new Set(all.filter((m) => m.supersededBy).map((m) => m.id));
    for (const m of active) {
      if (m.provenance && m.provenance.length > 0) {
        const hasValidProvenance = m.provenance.some((id) => !supersededIds.has(id));
        if (!hasValidProvenance) {
          findings.push({
            type: CURATION_TYPES.ORPHANED,
            severity: 'medium',
            memoryIds: [m.id],
            evidence: `Memory cites superseded provenance: ${m.provenance.join(', ')}`,
            suggestion: 'Verify if this memory still holds; update provenance or supersede.',
          });
        }
      }
    }
    return findings;
  }

  async _synthesizeWithLLM(findings, memories, { llm, provider }) {
    const prompt = `You are a memory curator. Review these findings and propose concrete diffs.
Return ONLY JSON: {"diffs":[{"memoryId":"...","action":"supersede|update|archive","newText":"...","reason":"..."}]}
Rules:
- Only propose changes for findings with severity high or medium
- For contradictions, pick the memory that aligns with external evidence (if any) or the more recent
- For duplications, keep the more specific; supersede the other
- For staleness, only archive if truly obsolete
- Each diff must cite the finding evidence`;

    const body = findings.map((f, i) => `${i}. [${f.severity}] ${f.evidence} (ids: ${f.memoryIds.join(', ')})`).join('\n');

    const stream = llm.chatStreamWithFallback && Array.isArray(llm.providerChain)
      ? llm.chatStreamWithFallback({ providers: llm.providerChain(provider), system: prompt, messages: [{ role: 'user', content: body }], maxTokens: 500 })
      : llm.chatStream({ provider, system: prompt, messages: [{ role: 'user', content: body }], maxTokens: 500 });

    let text = '';
    for await (const { delta, done } of stream) {
      if (done) break;
      text += delta;
    }

    const parsed = extractJson(text);
    if (!parsed || !Array.isArray(parsed.diffs)) return null;
    return parsed.diffs.filter((d) => d.memoryId && d.action && ['supersede', 'update', 'archive'].includes(d.action));
  }

  async applyDiffs(diffs, { user = 'anon', runId = null } = {}) {
    const results = [];
    for (const diff of diffs) {
      if (diff.action === 'supersede') {
        const mem = this.store.listMemories(user).find((m) => m.id === diff.memoryId);
        if (mem) {
          mem.supersededBy = diff.reason ?? 'curated';
          await this.store.save?.();
          results.push({ memoryId: diff.memoryId, action: 'superseded', ok: true });
        }
      } else if (diff.action === 'update' && diff.newText) {
        const updated = await this.update(diff.memoryId, { text: diff.newText }, { user, runId });
        results.push({ memoryId: diff.memoryId, action: 'updated', ok: !!updated });
      } else if (diff.action === 'archive') {
        const mem = this.store.listMemories(user).find((m) => m.id === diff.memoryId);
        if (mem) {
          mem.supersededBy = 'archived';
          await this.store.save?.();
          results.push({ memoryId: diff.memoryId, action: 'archived', ok: true });
        }
      }
    }
    return results;
  }
}

export async function runCurationPass(store, { user = 'anon', llm, provider, dryRun = true } = {}) {
  const curator = new MemoryCurator(store);
  return curator.curate({ user, llm, provider, dryRun });
}