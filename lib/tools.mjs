function evaluate(src) {
  const tokens = src.match(/\d+\.?\d*|[+\-*/()]/g) ?? [];
  if (tokens.length === 0) throw new Error('empty expression');
  let i = 0;
  const peek = () => tokens[i];
  const eat = (t) => { if (tokens[i] !== t) throw new Error(`expected ${t}`); i++; };
  function expr() { let l = term(); while (peek() === '+' || peek() === '-') { const o = tokens[i++]; const r = term(); l = o === '+' ? l + r : l - r; } return l; }
  function term() { let l = factor(); while (peek() === '*' || peek() === '/') { const o = tokens[i++]; const r = factor(); l = o === '*' ? l * r : l / r; } return l; }
  function factor() {
    const t = tokens[i];
    if (t === '(') { i++; const v = expr(); eat(')'); return v; }
    if (t === '-') { i++; return -factor(); }
    if (t === '+') { i++; return factor(); }
    if (t !== undefined && /^\d/.test(t)) { i++; return parseFloat(t); }
    throw new Error(`unexpected token: ${t ?? 'end'}`);
  }
  const v = expr();
  if (i !== tokens.length) throw new Error('trailing input');
  if (!Number.isFinite(v)) throw new Error('result is not finite');
  return v;
}

import { planProject, formatClock } from './director.mjs';
import { isPrivateAddress, safeFetchText, scanSecrets } from './security.mjs';
import { artifactStore, isSafeId } from './evaluation/artifact-store.mjs';
import { isIP } from 'node:net';

export function contentTypeFor(name) {
  if (/\.py$/i.test(name)) return 'text/x-python';
  if (/\.(md|txt)$/i.test(name)) return 'text/markdown';
  if (/\.(js|ts|mjs|cjs)$/i.test(name)) return 'text/javascript';
  if (/\.json$/i.test(name)) return 'application/json';
  if (/\.html?$/i.test(name)) return 'text/html';
  return 'text/plain';
}

// Core tools: safe for any execution role (builder/worker). No orchestration
// control-plane tools live here — dispatch/meta-tools are planner-only.
export const CORE_TOOLS = {
  calculator: {
    name: 'calculator', risk: 'safe', description: 'Evaluate arithmetic.',
    run: ({ expression }) => {
      if (typeof expression !== 'string') throw new Error('expression must be a string');
      return evaluate(expression);
    },
  },
  clock: {
    name: 'clock', risk: 'safe', description: 'Return current ISO timestamp.',
    run: () => new Date().toISOString(),
  },
  remember: {
    name: 'remember', risk: 'safe', description: 'Save a fact to vector memory.',
    run: async ({ text }, { memory, user }) => {
      if (typeof text !== 'string' || !text.trim()) throw new Error('text required');
      const m = await memory.add(text.trim(), [], user);
      return `saved ${m.id.slice(0, 8)}`;
    },
  },
  recall: {
    name: 'recall', risk: 'safe', description: 'Search memory using the memory router (factual -> vector, associative -> graph, complex -> both).',
    run: async ({ query, k, at }, { memory, archivist, user }) => {
      // Prefer router-based retrieval when the Archivist is available (vector + graph).
      if (archivist?.retrieveWithRouter) {
        const result = await archivist.retrieveWithRouter(query ?? '', { user, k: k ?? 6, at });
        if (result.items.length === 0) return 'no matches';
        const lines = result.items.map((it) => {
          if (it.source === 'graph') {
            const e = it.edge;
            return `[graph ${it.score?.toFixed(2)}] ${e.source} --${e.predicate}--> ${e.target}`;
          }
          return `[${it.memory.id.slice(0, 8)} score=${(it.score ?? 0).toFixed(2)}] ${it.memory.text}`;
        });
        return `route=${result.classification.route} (conf=${result.classification.confidence})\n${lines.join('\n')}`;
      }
      // Fallback: pure vector search.
      const hits = memory.search(query ?? '', { k: k ?? 5, user });
      if (hits.length === 0) return 'no matches';
      return hits.map((h) => `[${h.mem.id.slice(0, 8)} score=${h.score.toFixed(2)}] ${h.mem.text}`).join('\n');
    },
  },
  sd_generate: {
    name: 'sd_generate', risk: 'guarded', description: 'Stable Diffusion image generation.',
    run: async ({ prompt, width = 512, height = 512 }) => {
      const url = process.env.SD_ENDPOINT;
      if (!url) throw new Error('SD_ENDPOINT not configured');
      const res = await fetch(`${url}/sdapi/v1/txt2img`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, width, height, steps: 20 }),
      });
      if (!res.ok) throw new Error(`sd ${res.status}`);
      const data = await res.json();
      const b64 = data.images?.[0];
      if (!b64) throw new Error('no image returned');
      return `data:image/png;base64,${b64}`;
    },
  },
  storyboard: {
    name: 'storyboard', risk: 'safe',
    description: 'Turn a creative brief into a storyboard, timeline, captions, and NLE-ready exports.',
    run: ({ brief, platform, durationSeconds, aspect, scenes, tone, pace, fps, seed }) => {
      const plan = planProject({ brief, platform, durationSeconds, aspect, scenes, tone, pace, fps, seed });
      const lines = [
        `STORYBOARD · ${plan.title}`,
        `${plan.durationSeconds}s · ${plan.aspect} · ${plan.platformLabel} · ${plan.fps} fps · ${plan.scenes.length} scenes`,
        `Hook: ${plan.hook.text}`,
        '',
        ...plan.scenes.map((scene) => `${scene.index}. ${formatClock(scene.startMs)}–${formatClock(scene.endMs)} ${scene.role}: ${scene.shot} / ${scene.camera} — ${scene.onScreenText}`),
        '',
        `CTA: ${plan.cta.text}`,
        `Palette: ${plan.palette.name} (${plan.palette.colors[2].hex}, ${plan.palette.colors[3].hex})`,
        'Open /director.html to edit the cut and download SRT, EDL, FCPXML, or OTIO.',
      ];
      return lines.join('\n');
    },
  },
  external_http: {
    name: 'external_http', risk: 'guarded',
    description: 'Fetch a URL from an operator-configured egress allowlist (default-deny).',
    // Defense in depth: the security gate already enforces the allowlist +
    // approval, but re-check here so the tool is safe even if called directly.
    run: async ({ url }, { signal } = {}) => {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('url must be http(s)');
      let host;
      try { host = new URL(url).hostname.toLowerCase(); } catch { throw new Error('invalid url'); }
      if (isPrivateHost(host)) throw new Error('private/loopback host blocked');
      const allow = (process.env.EXTERNAL_HTTP_ALLOWLIST ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (allow.length === 0) throw new Error('egress denied: no allowlist configured');
      const ok = allow.some((a) => host === a || host.endsWith(`.${a}`));
      if (!ok) throw new Error(`egress denied: ${host} not in allowlist`);
      const res = await fetch(url, { signal, redirect: 'error' });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const body = await res.text();
      return body.slice(0, 20000);
    },
  },
  // write_artifact: save a text artifact (code, report, notes) to the run's
  // artifact store. Provide `content` for exact text or `requirement` to have
  // the model author it. Name-validated (no traversal), secret-scanned, and
  // confined to the artifact store. Safe for any role: it neither executes
  // nor egresses.
  write_artifact: {
    name: 'write_artifact', risk: 'safe',
    description: 'Save a text artifact (code, report, notes) to the run artifact store. filename: simple filename (no directories). Provide content (exact text) or requirement (let the model author it).',
    run: async ({ filename, content, requirement, language = 'text' }, { runId, provider, signal } = {}) => {
      if (!runId) throw new Error('write_artifact requires a runId');
      if (!isSafeId(filename)) throw new Error(`invalid artifact filename: ${filename}`);
      let text = content;
      if (text == null) {
        if (typeof requirement !== 'string' || !requirement.trim()) throw new Error('provide content or requirement');
        const { chatStreamWithFallback } = await import('./llm.mjs');
        const isCode = !/^(text|md|markdown|json)$/i.test(language);
        const sys = isCode
          ? `You are a precise ${language} code author. Write complete, runnable ${language} code that satisfies the requirement. Output ONLY the code, no fences, no explanations, no commentary.`
          : `You are a precise writer. Write the complete content requested below. Output ONLY the final text, no fences, no explanations, no commentary.`;
        let buf = '';
        for await (const c of chatStreamWithFallback({
          providers: provider ? [provider] : undefined,
          system: sys,
          messages: [{ role: 'user', content: requirement }],
          maxTokens: 1024, temperature: 0.2, signal,
        })) buf += c.delta ?? '';
        text = buf.trim();
        if (!text) throw new Error('artifact generation returned empty content');
      }
      if (typeof text !== 'string') throw new Error('content must be a string');
      if (scanSecrets(text).length) throw new Error('artifact contains secret material');
      const saved = await artifactStore.saveArtifact(runId, filename, text, { contentType: contentTypeFor(filename) });
      return `saved ${filename} (${saved.size} bytes)`;
    },
  },
};

// Planner/Commander-only tools. Never exposed to Builder/worker execution.
export const PLANNER_TOOLS = {
  dispatch: {
    name: 'dispatch', risk: 'guarded',
    description: 'Planner-only: request delegation/orchestration. Not executable by builder workers.',
    run: async () => { throw new Error('dispatch is planner-only and cannot be executed directly'); },
  },
  deep_research: {
    name: 'deep_research', risk: 'guarded',
    description: 'Planner-only: autonomous multi-step web research with iterative refinement. Requires EXTERNAL_HTTP_ALLOWLIST.',
    run: async ({ topic, maxIterations = 5, maxPagesPerIteration = 3, initialQueries = [] }, { signal, store } = {}) => {
      const { deepResearch } = await import('./research/deep.mjs');
      const result = await deepResearch(topic, {
        maxIterations,
        maxPagesPerIteration,
        initialQueries: initialQueries.length ? initialQueries : [topic],
        store,
        signal,
      });
      return { summary: result.synthesis, findings: result.findings.length, iterations: result.iterations, pagesVisited: result.pagesVisited };
    },
  },
  ask_human: {
    name: 'ask_human', risk: 'guarded',
    description: 'Planner-only: pause execution and wait for human approval. Returns the human\'s decision.',
    run: async ({ question, options = ['approve', 'reject'], timeoutMs = 3600000 }, { runId, store, signal } = {}) => {
      if (!runId || !store) throw new Error('ask_human requires runId and store in context');
      
      // Emit HITL wait event - this will be picked up by the orchestrator
      const waitId = `hitl:${runId}:${Date.now()}`;
      await store.setIdempotencyKey?.(waitId, { 
        type: 'hitl_wait', 
        question, 
        options, 
        status: 'pending',
        createdAt: Date.now(),
        expiresAt: Date.now() + timeoutMs,
      });
      
      // Wait for human response via signal
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          store.deleteIdempotencyKey?.(waitId);
          reject(new Error('HITL timeout: no human response'));
        }, timeoutMs);
        
        // Check for existing response
        const checkResponse = () => {
          const response = store.getIdempotencyKey?.(`${waitId}:response`);
          if (response) {
            clearTimeout(timeout);
            store.deleteIdempotencyKey?.(waitId);
            store.deleteIdempotencyKey?.(`${waitId}:response`);
            resolve(response.decision);
          }
        };
        
        // Poll for response (in production, this would be event-driven)
        const interval = setInterval(checkResponse, 1000);
        checkResponse(); // Check immediately
        signal?.addEventListener('abort', () => {
          clearTimeout(timeout);
          clearInterval(interval);
          reject(new Error('HITL aborted'));
        });
      });
    },
  },
};

// Full registry (all tools known to the system). Use toolsForRole()/listToolsForRole()
// for role-scoped views; TOOLS remains for backward-compatible enumeration.
export const TOOLS = { ...CORE_TOOLS, ...PLANNER_TOOLS };

function isPrivateHost(host) {
  if (host === 'localhost' || host === '::1') return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true; // link-local / cloud metadata
  if (/^0\./.test(host)) return true;
  return false;
}

const PLANNER_ROLES = new Set(['planner', 'commander']);

export function toolsForRole(role = 'builder') {
  if (PLANNER_ROLES.has(role)) return { ...CORE_TOOLS, ...PLANNER_TOOLS };
  return { ...CORE_TOOLS };
}

export async function runTool(name, args, ctx, opts = {}) {
  const role = typeof opts === 'string' ? opts : opts?.role;
  const registry = role ? toolsForRole(role) : TOOLS;
  const tool = registry[name];
  if (!tool) {
    // Distinguish "exists but not in this role's registry" for clean invariant errors.
    if (role && TOOLS[name]) throw new Error(`tool_not_in_registry: ${name}`);
    throw new Error(`unknown tool: ${name}`);
  }

  // Idempotency support: if runId provided, check for existing execution
  const runId = ctx?.runId;
  const store = ctx?.store;
  if (runId && store && tool.risk !== 'safe') {
    const idemKey = `tool:${runId}:${name}:${JSON.stringify(args)}`;
    const existing = store.getIdempotencyKey?.(idemKey);
    if (existing) {
      return existing.result;
    }
    try {
      const result = await tool.run(args ?? {}, ctx);
      store.setIdempotencyKey?.(idemKey, { result, ts: Date.now() });
      return result;
    } catch (e) {
      // Don't cache failures - allow retry
      throw e;
    }
  }

  return await tool.run(args ?? {}, ctx);
}

// Creative/video tools are opt-in (VILLAGE_VIDEO=1). They stay out of the core
// registry otherwise, so the zero-dependency core surface is unchanged.
if (process.env.VILLAGE_VIDEO === '1' || process.env.VILLAGE_VIDEO === 'true') {
  const { VIDEO_TOOLS } = await import('./video/tools.mjs');
  Object.assign(CORE_TOOLS, VIDEO_TOOLS);
  Object.assign(TOOLS, VIDEO_TOOLS);
}

export function listTools() {
  return Object.values(TOOLS).map((t) => ({ name: t.name, risk: t.risk, description: t.description }));
}

export function listToolsForRole(role = 'builder') {
  return Object.values(toolsForRole(role)).map((t) => ({ name: t.name, risk: t.risk, description: t.description }));
}