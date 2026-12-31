// Load .env into process.env BEFORE any other import reads it (see lib/env.mjs).
import './lib/env.mjs';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { loadEnvSync } from './lib/env.mjs';
loadEnvSync();

import { publicAgents } from './lib/agents.mjs';
import { Store, recoverInterruptedRuns } from './lib/store.mjs';
import { orchestrate } from './lib/orchestrator.mjs';
import { createMetrics } from './lib/metrics.mjs';
import { VectorMemory } from './lib/memory.mjs';
import { Archivist } from './lib/archivist.mjs';
import { probeAllProviders, listProviders, defaultProvider, providerHealth, chatStream, chatStreamWithFallback, providerChain } from './lib/llm.mjs';
import { providerQuota } from './lib/provider-quota.mjs';
import { signExport } from './lib/signature.mjs';
import { SecurityReviewer } from './lib/security.mjs';
import { WantBoard } from './lib/wants.mjs';
import { GodMode } from './lib/godmode.mjs';
import { Chronicle } from './lib/chronicle.mjs';
import { Town } from './lib/town.mjs';
import { loadSkills, publicSkill } from './lib/skills.mjs';
import { CapabilityRegistry } from './lib/capabilities.mjs';
import { CitizenRegistry } from './lib/citizens.mjs';
import { Academy } from './lib/academy/index.mjs';
import { verifySignedCapabilityEvidence } from './lib/evaluation/capability-evidence.mjs';
import { redact, redactError } from './lib/redact.mjs';
import { makeCrossSessionMemory } from './lib/cross-session-memory.mjs';
import { planProject, exportProject, buildExports, FORMATS, PLATFORMS, ASPECTS, TONE_NAMES, PACE_NAMES, FPS_VALUES } from './lib/director.mjs';
import { TEASER_DIR, isTeaserFilename, renderTeaser } from './lib/director-teaser.mjs';
import { routeModel, listRouteableModels } from './lib/model-router.mjs';
import { classifyFailure } from './lib/failures.mjs';
import { agentCard } from './lib/protocol/agent-card.mjs';
import { toAgUiEvents, runStarted, runFinished, runError, sseFrame } from './lib/protocol/ag-ui.mjs';
import { listTools, listToolsForRole } from './lib/tools.mjs';
import { buildOrg } from './lib/dept/org.mjs';
import { King } from './lib/dept/king.mjs';
import { Metropolis } from './lib/dept/orchestrator.mjs';
import { makePipelineAdapter } from './lib/dept/adapter.mjs';
import { initializeRuntime, namespaceMiddleware, RuntimeConfig } from './lib/runtime/index.mjs';
import { ReviewCouncil, CUSTOMER_PROFILES, REVIEWER_ROLES, CORE_TASKS } from './lib/review-council.mjs';

export const ORG_CONFIG = [
  { id: 'math', toolSet: ['calculator'], heads: [{ id: 'arith-head', toolSet: ['calculator'], workerTypes: ['arithmetic', 'multi-step-math'], maxConcurrentWorkers: 10 }] },
  { id: 'memory', toolSet: ['remember', 'recall'], heads: [{ id: 'memory-head', toolSet: ['remember', 'recall'], workerTypes: ['memory-remember', 'memory-recall'], maxConcurrentWorkers: 10 }] },
  { id: 'retrieval', toolSet: ['recall', 'external_http'], heads: [{ id: 'retrieval-head', toolSet: ['recall', 'external_http'], workerTypes: ['research', 'multi-hop'], maxConcurrentWorkers: 10 }] },
  { id: 'planning', toolSet: ['calculator', 'clock', 'recall'], heads: [{ id: 'planning-head', toolSet: ['calculator', 'clock', 'recall'], workerTypes: ['multi-step-plan', 'synthesis'], maxConcurrentWorkers: 10 }] },
  { id: 'critique', toolSet: [], heads: [{ id: 'critique-head', toolSet: [], workerTypes: ['critique', 'review'], maxConcurrentWorkers: 10 }] },
];

const VIDEO_ENABLED = process.env.VILLAGE_VIDEO === '1' || process.env.VILLAGE_VIDEO === 'true';

const RUNTIME_ENABLED = process.env.VILLAGE_RUNTIME === '1' || process.env.VILLAGE_RUNTIME === 'true';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = resolve(join(HERE, 'public'));
const DATA_FILE = process.env.VILLAGE_STATE_PATH
  ? resolve(process.env.VILLAGE_STATE_PATH)
  : resolve(join(HERE, 'data', 'state.sqlite'));
const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY = 64 * 1024;
const MAX_MESSAGE = 20_000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;
const API_TOKEN = process.env.VILLAGE_API_TOKEN;
const REQUIRE_TOKEN = Boolean(API_TOKEN);
if (REQUIRE_TOKEN && Buffer.byteLength(API_TOKEN) < 32) {
  throw new Error('VILLAGE_API_TOKEN must be at least 32 bytes');
}

const MIME = new Map(Object.entries({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }));

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function send(res, status, body, extra = {}, head = false) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': buf.length, ...extra });
  head ? res.end() : res.end(buf);
  return true;
}
function sendJson(res, status, data, head = false) { send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' }, head); }
function sendProblem(res, status, problem, head = false) {
  return send(res, status, JSON.stringify(problem), { 'Content-Type': 'application/problem+json; charset=utf-8' }, head);
}

// SSE schema version (#75). Bump when the event contract changes.
const SSE_SCHEMA_VERSION = 1;

// Backpressure (#7): cap concurrent runs and SSE clients. Excess is shed with
// 503 + Retry-After rather than piling up.
const MAX_ACTIVE_RUNS = 32;

// Stable, machine-readable error codes (#77). Clients branch on `code`, not the
// human `error` string. Unknown statuses fall back to the status-derived code.
const ERROR_CODES = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED', 408: 'TIMEOUT', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE', 422: 'UNPROCESSABLE', 429: 'RATE_LIMITED',
  503: 'UNAVAILABLE', 500: 'INTERNAL',
};
const ERROR_TITLES = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 413: 'Payload Too Large',
  415: 'Unsupported Media Type', 422: 'Unprocessable Content', 429: 'Too Many Requests',
  500: 'Internal Server Error', 503: 'Service Unavailable',
};
// RFC 9457 problem details. `error` and `code` are kept as extension members
// for existing clients; new clients should branch on `code` / `status`.
function sendError(res, status, message, hint = undefined, head = false) {
  const problem = {
    type: 'about:blank',
    title: ERROR_TITLES[status] ?? `HTTP ${status}`,
    status,
    detail: message,
    code: ERROR_CODES[status] ?? `HTTP_${status}`,
    error: message,
  };
  if (hint) problem.hint = hint;
  if (typeof res.problemInstance === 'string') problem.instance = res.problemInstance;
  return sendProblem(res, status, problem, head);
}

// Idempotency (#8): dedupe side-effecting requests by client-supplied key.
// A repeated Idempotency-Key returns the stored response instead of re-running.
// Keys are scoped by user and route: two users (or two endpoints) that happen
// to pick the same key must not see each other's cached response.
const idempotency = new Map(); // scoped key -> { status, body, ts }
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
function idempotencyKey(req, user, scope) {
  const raw = req.headers['idempotency-key'];
  return typeof raw === 'string' && raw.length ? `${user}:${scope}:${raw}` : null;
}
function idempotencyGet(key) {
  const e = idempotency.get(key);
  if (!e) return null;
  if (Date.now() - e.ts > IDEMPOTENCY_TTL_MS) { idempotency.delete(key); return null; }
  return e;
}
function idempotencySet(key, status, body) { idempotency.set(key, { status, body, ts: Date.now() }); }
setInterval(() => { const now = Date.now(); for (const [k, e] of idempotency) if (now - e.ts > IDEMPOTENCY_TTL_MS) idempotency.delete(k); }, IDEMPOTENCY_TTL_MS).unref();

const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now - b.start > RATE_WINDOW_MS) { buckets.set(ip, { start: now, count: 1 }); return false; }
  b.count += 1;
  return b.count > RATE_MAX;
}
setInterval(() => { const now = Date.now(); for (const [ip, b] of buckets) if (now - b.start > RATE_WINDOW_MS) buckets.delete(ip); }, RATE_WINDOW_MS).unref();

function sessionOf(req, ctx) {
  const raw = String(req.headers.cookie ?? '');
  const m = raw.match(/(?:^|;\s*)village_session=([^;]+)/);
  const sid = m?.[1];
  if (!sid || !ctx?.sessions) return null;
  const session = ctx.sessions.get(sid);
  if (!session) return null;
  if (Date.now() > session.createdAt + 24 * 60 * 60 * 1000) { ctx.sessions.delete(sid); return null; }
  return session;
}

function checkToken(req, _url, ctx) {
  if (!REQUIRE_TOKEN) return true;
  if (sessionOf(req, ctx)) return true;
  // Header-only: a `?token=` fallback leaks the credential into access logs,
  // browser history, Referer headers, and any proxy in between.
  const hdr = req.headers['authorization'];
  const given = hdr?.startsWith('Bearer ') ? hdr.slice(7) : null;
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(API_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
const userOf = (req, ctx) => {
  // Authentication model (see README "Authentication modes"):
  //  1. A valid session cookie always wins — password and token logins both
  //     carry a user identity, so per-user run ownership/isolation applies
  //     in every mode once logged in.
  //  2. With VILLAGE_API_TOKEN set, non-session bearer callers share the
  //     single 'shared' identity (single-tenant API clients by design).
  //  3. Without a token and without a session, fall back to the
  //     x-village-user header — DEV ONLY: anyone can claim any name, so
  //     never expose this mode publicly.
  return sessionOf(req, ctx)?.user
    ?? (REQUIRE_TOKEN ? 'shared' : String(req.headers['x-village-user'] ?? 'anon'));
};
const ownerOf = (record) => record?.user ?? 'anon';

// Look up a run and enforce ownership in one place. Run IDs are unguessable,
// but a leaked ID must not become a cross-user read/cancel capability.
function ownedRun(ctx, runId, user) {
  const run = ctx.store.getRun(runId);
  if (!run) return { error: [404, 'run not found'] };
  if (ownerOf(run) !== user) return { error: [403, 'forbidden'] };
  return { run };
}

async function readJson(req, limit = MAX_BODY) {
  // Accept application/json and structured-syntax suffixes such as
  // application/merge-patch+json; reject anything else (including jsonp).
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const isJson = type === 'application/json' || /^application\/[a-z0-9.+-]+\+json$/.test(type);
  if (!isJson) { const e = new Error('Unsupported Media Type'); e.status = 415; throw e; }
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) { const e = new Error('Payload Too Large'); e.status = 413; throw e; }
    chunks.push(c);
  }
  if (size === 0) return {};
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const e = new Error('Invalid JSON'); e.status = 400; throw e; }
  // Every route treats the body as an object. Rejecting null/arrays/primitives
  // here avoids TypeError-driven 500s such as `null.message`.
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const e = new Error('JSON body must be an object'); e.status = 400; throw e;
  }
  return parsed;
}

async function serveStatic(req, res, pathname) {
  const head = req.method === 'HEAD';
  let rel;
  try { rel = decodeURIComponent(pathname); }
  catch { return send(res, 400, 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' }, head); }
  if (rel.includes('\0')) return send(res, 400, 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  const relPath = rel === '/' ? '/index.html' : rel;
  const safe = normalize(relPath).replace(/^([/\\]|\.\.[/\\])+/, '');
  const filePath = resolve(join(PUBLIC_DIR, safe));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  let info;
  try { info = await stat(filePath); } catch { info = null; }
  if (!info || !info.isFile()) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  let data = await readFile(filePath);
  const type = MIME.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
  send(res, 200, data, { 'Content-Type': type }, head);
}

// Byte ranges keep <video> seeking responsive without adding a streaming
// dependency. Invalid ranges get 416 as required by RFC 9110.
function parseByteRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return 'invalid';
  let start = match[1] === '' ? null : Number(match[1]);
  let end = match[2] === '' ? null : Number(match[2]);
  if (start === null && end === null) return 'invalid';
  if (start === null) {
    start = Math.max(0, size - end);
    end = size - 1;
  } else if (end === null || end >= size) {
    end = size - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) return 'invalid';
  return { start, end };
}

async function serveTeaser(req, res, name, head) {
  if (!isTeaserFilename(name)) return sendError(res, 404, 'teaser not found', undefined, head);
  const filePath = resolve(join(TEASER_DIR, name));
  if (!filePath.startsWith(TEASER_DIR + sep)) return sendError(res, 404, 'teaser not found', undefined, head);
  let info;
  try { info = await stat(filePath); } catch { info = null; }
  if (!info || !info.isFile() || info.size === 0) return sendError(res, 404, 'teaser not found', undefined, head);

  const size = info.size;
  const headers = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };
  const range = parseByteRange(req.headers.range, size);
  if (range === 'invalid') {
    res.writeHead(416, { ...SECURITY_HEADERS, ...headers, 'Content-Range': `bytes */${size}` });
    res.end();
    return true;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  res.writeHead(range ? 206 : 200, {
    ...SECURITY_HEADERS,
    ...headers,
    'Content-Length': end - start + 1,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  if (head) {
    res.end();
    return true;
  }
  // Stream from disk so a long teaser never sits fully in memory.
  const stream = createReadStream(filePath, { start, end });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
  return true;
}

export async function createApp({ store, metrics } = {}) {
  const _store = store ?? new Store(DATA_FILE);
  const _metrics = metrics ?? createMetrics();
  const _memory = new VectorMemory(_store);
  const evidencePublicKey = process.env.CAPABILITY_EVIDENCE_PUBLIC_KEY?.replace(/\\n/g, '\n');
  const _capabilities = new CapabilityRegistry(_store, {
    evidenceVerifier: (evidence, capability) => {
      const { attestation, ...submittedEvidence } = evidence;
      return verifySignedCapabilityEvidence(attestation, {
        publicKey: evidencePublicKey,
        expectedKeyId: process.env.CAPABILITY_EVIDENCE_KEY_ID,
        expectedManifestHash: capability.manifestHash,
        expectedEvidence: submittedEvidence,
      });
    },
  });
  const _citizens = new CitizenRegistry(_store, _capabilities);
  const _academy = new Academy(_store);
  const _aborts = new Map();
  const _archivist = new Archivist(_store);
  const _security = new SecurityReviewer({ store: _store, provider: defaultProvider(), llm: { chatStream, chatStreamWithFallback, providerChain } });
  const _wants = new WantBoard(_store);
  const _god = new GodMode(_store);
  const _chronicle = new Chronicle(_store);
  const _town = new Town(_store);
  const ctx = { store: _store, metrics: _metrics, memory: _memory, capabilities: _capabilities, citizens: _citizens, aborts: _aborts, archivist: _archivist, security: _security, wants: _wants, god: _god, chronicle: _chronicle, town: _town, draining: false, writers: new Map(), sessions: new Map(), killSwitch: false };

  ctx.academy = _academy;

  const _org = buildOrg({ departments: ORG_CONFIG });
  const _king = new King({ budgetMaxUsd: Number(process.env.VILLAGE_BUDGET_USD ?? 5) });
  const _pipeline = makePipelineAdapter({ provider: defaultProvider(), store: _store, user: process.env.PIPELINE_SYSTEM_USER ?? 'system' });
  const _metropolis = new Metropolis({ org: _org, king: _king, runPipeline: _pipeline });
  ctx.king = _king;
  ctx.metropolis = _metropolis;

  // Graceful drain (#4): stop accepting new runs, abort in-flight runs (their
  // SSE handlers emit 'cancelled'/'interrupted' and close), then flush the
  // store. Returns a promise that resolves once all active runs have aborted.
  ctx.beginDrain = () => {
    ctx.draining = true;
    for (const ac of _aborts.values()) { try { ac.abort(); } catch { /* already gone */ } }
    return _store.flush?.() ?? Promise.resolve();
  };

  // Initialize distributed runtime if enabled
  let _runtime = null;
  if (RUNTIME_ENABLED) {
    _runtime = await initializeRuntime(RuntimeConfig.production({
      health: { port: Number(process.env.VILLAGE_HEALTH_PORT ?? 8080) },
      namespace: { defaultQuota: { budgetUsd: Number(process.env.VILLAGE_BUDGET_USD ?? 500), maxWorkers: 20, maxRunsPerMinute: 500 } },
    }));
    // Expose runtime components on context for route handlers
    ctx.runtime = _runtime;
    ctx.namespaceManager = _runtime.namespaceManager;
    ctx.clusterManager = _runtime.clusterManager;
    ctx.healthEndpoint = _runtime.healthEndpoint;
    // Override beginDrain to include runtime shutdown
    const originalBeginDrain = ctx.beginDrain;
    ctx.beginDrain = async () => {
      await originalBeginDrain();
      if (_runtime) await _runtime.shutdown();
    };
  }

  const server = createServer(async (req, res) => {
    const head = req.method === 'HEAD';
    const t0 = Date.now();
    _metrics.inc('requests');
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      res.problemInstance = url.pathname;
      const ip = req.socket.remoteAddress ?? 'unknown';
      const isRun = req.method === 'POST' && /^\/api\/(conversations\/[^/]+\/chat|runs\/[^/]+\/resume|godmode|town\/tick|citizens\/[^/]+\/academy\/model\/[^/]+\/attempt)$/.test(url.pathname);
      // While draining, refuse new run-creating requests with 503 + Retry-After.
      if (ctx.draining && isRun) {
        res.setHeader('Retry-After', '5');
        return sendError(res, 503, 'server is draining; retry later', 'retry after the server restarts', head);
      }
      // Backpressure (#7): shed new runs when the concurrency cap is reached.
      if (isRun && ctx.aborts.size >= MAX_ACTIVE_RUNS) {
        res.setHeader('Retry-After', '2');
        return sendError(res, 503, 'too many active runs', 'retry shortly', head);
      }
      if (url.pathname.startsWith('/api/') && rateLimited(ip)) return sendError(res, 429, 'Too Many Requests', 'slow down', head);
      if (url.pathname.startsWith('/api/') && url.pathname !== '/api/auth/login' && url.pathname !== '/api/auth/register' && !checkToken(req, url, ctx)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', head);
      if (ctx.killSwitch && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/admin/')) return sendError(res, 503, 'service suspended (kill switch active)', 'contact administrator', head);
      const handled = await route(req, res, url, ctx);
      // route() returns false only for non-API paths. Any other value means the
      // response was already written, including `return sendJson(...)` helpers
      // that used to leak `undefined` and trigger a second 405 write.
      if (handled !== false) { _metrics.observeLatency(Date.now() - t0); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'Method Not Allowed', undefined, head);
      await serveStatic(req, res, url.pathname);
      _metrics.observeLatency(Date.now() - t0);
    } catch (err) {
      _metrics.inc('errors');
      const status = Number.isInteger(err?.status) ? err.status : 500;
      // Redact secrets from logged and returned errors (#11).
      if (status >= 500) console.error('[server]', redactError(err));
      if (!res.headersSent) sendError(res, status, status === 500 ? 'Internal Server Error' : redact(err.message), undefined, head);
      else res.destroy();
    }
  });

  return { server, store: _store, metrics: _metrics, ctx, runtime: _runtime };
}

async function route(req, res, url, ctx) {
  const method = req.method;
  const parts = url.pathname.split('/').filter(Boolean);
  const user = userOf(req, ctx);

  // Protocol endpoints (A2A / AG-UI / agent card) are served outside /api.
  if (url.pathname === '/.well-known/agent-card.json' && method === 'GET') {
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http');
    const host = req.headers.host ?? `127.0.0.1:${PORT}`;
    sendJson(res, 200, agentCard({ baseUrl: `${proto}://${host}`, videoEnabled: VIDEO_ENABLED }));
    return true;
  }
  if (url.pathname === '/health/protocols' && method === 'GET') {
    const storeHealth = await ctx.store.ping().catch((e) => ({ ok: false, error: e.message }));
    sendJson(res, 200, {
      ok: storeHealth.ok,
      store: storeHealth,
      killSwitch: Boolean(ctx.killSwitch),
      protocols: { a2a: '1.0', mcp: '2024-11-05', agui: '1.0' },
      adapters: { a2a: true, mcp: true, agui: true },
    });
    return true;
  }
  if (url.pathname === '/ai-catalog.json' && method === 'GET') {
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http');
    const host = req.headers.host ?? `127.0.0.1:${PORT}`;
    const card = agentCard({ baseUrl: `${proto}://${host}`, videoEnabled: VIDEO_ENABLED });
    sendJson(res, 200, {
      catalogVersion: 'ard-1.0',
      ...card,
      trust: { signedEvidence: true, verificationCertificates: 'pbp/v1', protocols: { a2a: '1.0', mcp: '2024-11-05', agui: '1.0' } },
    });
    return true;
  }
  if (url.pathname === '/a2a' && method === 'POST') {
    if (!checkToken(req, url, ctx)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', false), true;
    await handleA2A(req, res, ctx, user); return true;
  }
  if (url.pathname === '/ag-ui/run' && method === 'POST') {
    if (!checkToken(req, url, ctx)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', false), true;
    await handleAgUi(req, res, ctx, user); return true;
  }

  if (parts[0] !== 'api') return false;

  // Kill switch (admin-only via the API token gate above): abort every active
  // run and revoke all capability tokens. Reset re-enables the API.
  if (url.pathname === '/api/admin/kill-switch' && method === 'POST') {
    ctx.killSwitch = true;
    let abortedRuns = 0;
    for (const ac of ctx.aborts.values()) { try { ac.abort(); abortedRuns++; } catch { /* already settled */ } }
    const revokedCapabilities = ctx.security?.revokeAllCapabilities?.() ?? 0;
    sendJson(res, 200, { ok: true, killed: true, abortedRuns, revokedCapabilities });
    return true;
  }
  if (url.pathname === '/api/admin/kill-switch/reset' && method === 'POST') {
    ctx.killSwitch = false;
    sendJson(res, 200, { ok: true, killed: false });
    return true;
  }

  // Auth: per-user accounts (scrypt-hashed passwords) plus the legacy shared
  // API token. Login issues an HttpOnly session cookie so browser clients
  // authenticate without exposing credentials to JS-readable storage.
  // Registration is bootstrap-only (first user) unless explicitly enabled.
  if (url.pathname === '/api/auth/register' && method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const username = String(body?.username ?? '').trim();
    const password = String(body?.password ?? '');
    const usersExist = Object.keys(ctx.store.data.users ?? {}).length > 0;
    const allowed = !usersExist || process.env.VILLAGE_ALLOW_REGISTRATION === '1';
    if (!allowed) { sendError(res, 403, 'Forbidden', 'registration is invite-only (set VILLAGE_ALLOW_REGISTRATION=1)', false); return true; }
    if (!username || password.length < 8) { sendError(res, 422, 'username and password (>=8 chars) required', undefined, false); return true; }
    try {
      const user = await ctx.store.createUser(username, password);
      sendJson(res, 201, { ok: true, user: user.username });
    } catch (e) { sendError(res, 409, e.message, undefined, false); }
    return true;
  }
  if (url.pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const issueSession = (sessionUser, via) => {
      const sid = crypto.randomUUID();
      ctx.sessions.set(sid, { user: sessionUser, via, createdAt: Date.now() });
      const secure = String(req.headers['x-forwarded-proto'] ?? '').startsWith('https') ? '; Secure' : '';
      res.setHeader('Set-Cookie', `village_session=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400${secure}`);
      sendJson(res, 200, { ok: true, authenticated: true, user: sessionUser });
    };
    if (body?.username && body?.password) {
      if (ctx.store.verifyUserPassword(String(body.username), String(body.password))) {
        issueSession(String(body.username), 'password');
      } else {
        sendError(res, 401, 'Unauthorized', 'invalid credentials', false);
      }
      return true;
    }
    if (!REQUIRE_TOKEN) { sendJson(res, 200, { ok: true, authenticated: false }); return true; }
    const given = String(body?.token ?? '');
    const a = Buffer.from(given), b = Buffer.from(API_TOKEN);
    if (!(a.length === b.length && timingSafeEqual(a, b))) { sendError(res, 401, 'Unauthorized', 'invalid token', false); return true; }
    issueSession(String(body?.user ?? 'anon'), 'token');
    return true;
  }
  if (url.pathname === '/api/auth/logout' && method === 'POST') {
    const sid = String(req.headers.cookie ?? '').match(/(?:^|;\s*)village_session=([^;]+)/)?.[1];
    if (sid) ctx.sessions.delete(sid);
    res.setHeader('Set-Cookie', 'village_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Approval handoff for guarded tools: the running orchestrator polls the
  // store for approval:<runId>:<tool> after emitting approval_required.
  if (parts[1] === 'runs' && parts[3] === 'approve' && method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const { error } = ownedRun(ctx, parts[2], user);
    if (error) { sendError(res, error[0], error[1], undefined, false); return true; }
    const tool = String(body?.tool ?? '');
    if (!tool) { sendError(res, 422, 'tool required', undefined, false); return true; }
    const { approveToolCall } = await import('./lib/orchestrator.mjs');
    await approveToolCall(ctx.store, parts[2], tool);
    sendJson(res, 200, { ok: true, runId: parts[2], tool });
    return true;
  }

  // Namespace middleware for multi-tenancy (when runtime is enabled)
  if (ctx.namespaceManager) {
    const namespaceId = req.headers['x-namespace-id'] ?? req.headers['x-namespace'] ?? 'default';
    const ns = ctx.namespaceManager.getNamespace(namespaceId);
    if (!ns) return sendError(res, 404, `Namespace ${namespaceId} not found`);
    req.namespace = namespaceId;
    req.namespaceManager = ctx.namespaceManager;
    req.namespacedStore = ns.shardedStore;
  }

  // Health endpoints - use runtime health endpoint if available
  if (ctx.healthEndpoint && (parts[1] === 'health' || parts[1] === 'healthz' || parts[1] === 'readyz' || parts[1] === 'livez' || parts[1] === 'metrics')) {
    // Delegate to runtime health endpoint (mounted on separate port)
    // For backward compatibility, we still serve basic health here
  }

  if (parts.length === 2 && parts[1] === 'health' && method === 'GET') { sendJson(res, 200, { ok: true }); return true; }
  // Liveness (#9): process is up. Always 200 if the event loop is responding.
  if (parts.length === 2 && parts[1] === 'healthz' && method === 'GET') {
    if (ctx.healthEndpoint) {
      sendJson(res, 200, ctx.healthEndpoint.getLiveness());
    } else {
      sendJson(res, 200, { status: 'ok' });
    }
    return true;
  }
  // Readiness (#9): store loaded + write path OK + providers probed.
  if (parts.length === 2 && parts[1] === 'readyz' && method === 'GET') {
    if (ctx.healthEndpoint) {
      sendJson(res, 200, ctx.healthEndpoint.getReadiness());
    } else {
      const checks = { store: 'ok', write: 'ok', providers: 'ok' };
      let ok = true;
      try { await ctx.store.flush?.(); } catch { checks.write = 'fail'; ok = false; }
      if (process.env.VILLAGE_OFFLINE === '1' || process.env.VILLAGE_OFFLINE === 'true') {
        checks.providers = 'offline (mock)';
      } else {
        try { const p = await probeAllProviders(); if (p && typeof p === 'object') checks.providers = 'ok'; }
        catch { checks.providers = 'degraded'; }
      }
      if (ctx.draining) { checks.draining = true; ok = false; }
      sendJson(res, ok ? 200 : 503, { status: ok ? 'ready' : 'not_ready', checks });
    }
    return true;
  }
  if (parts.length === 2 && parts[1] === 'livez' && method === 'GET') {
    if (ctx.healthEndpoint) {
      sendJson(res, 200, ctx.healthEndpoint.getLiveness());
    } else {
      sendJson(res, 200, { status: 'alive' });
    }
    return true;
  }
  if (parts.length === 2 && parts[1] === 'metrics' && method === 'GET') {
    if (ctx.healthEndpoint) {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      send(res, 200, ctx.healthEndpoint.getMetrics(), { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    } else {
      sendJson(res, 200, ctx.metrics.snapshot());
    }
    return true;
  }
  if (parts.length === 2 && parts[1] === 'providers' && method === 'GET') { sendJson(res, 200, { providers: listProviders(), default: defaultProvider() }); return true; }
  if (parts.length === 3 && parts[1] === 'providers' && parts[2] === 'health' && method === 'GET') { sendJson(res, 200, { ...(await probeAllProviders({ force: true })), breakers: providerHealth() }); return true; }
  if (parts.length === 3 && parts[1] === 'providers' && parts[2] === 'quota' && method === 'GET') { sendJson(res, 200, providerQuota.getDashboard()); return true; }
  if (parts.length === 2 && parts[1] === 'agents' && method === 'GET') { sendJson(res, 200, { agents: publicAgents() }); return true; }
  // Creative workbench: a deterministic, offline pre-production plan.
  if (parts.length === 3 && parts[1] === 'director' && parts[2] === 'formats' && method === 'GET') {
    sendJson(res, 200, {
      formats: Object.entries(FORMATS).map(([id, meta]) => ({ id, ...meta })),
      platforms: Object.entries(PLATFORMS).map(([id, data]) => ({ id, label: data.label, aspect: data.aspect, durationSeconds: data.durationSeconds })),
      aspects: Object.keys(ASPECTS),
      tones: TONE_NAMES,
      paces: PACE_NAMES,
      fps: FPS_VALUES,
    });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'director' && parts[2] === 'plan' && method === 'POST') {
    const body = await readJson(req);
    try {
      const plan = planProject(body);
      sendJson(res, 200, { plan, exports: buildExports(plan) });
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status >= 500) console.error('[director]', redactError(e));
      sendError(res, status, status >= 500 ? 'failed to build the plan' : e.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'director' && parts[2] === 'export' && method === 'POST') {
    const body = await readJson(req, 256 * 1024);
    try {
      sendJson(res, 200, exportProject(body));
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status >= 500) console.error('[director]', redactError(e));
      sendError(res, status, status >= 500 ? 'failed to export the plan' : e.message);
    }
    return true;
  }
  // Render the plan as a silent palette-card MP4. This is optional: when
  // ffmpeg is not installed the endpoint reports 503 and the page still works.
  if (parts.length === 3 && parts[1] === 'director' && parts[2] === 'teaser' && method === 'POST') {
    const body = await readJson(req, 512 * 1024);
    try {
      const teaser = await renderTeaser(body.plan);
      sendJson(res, 200, { ok: true, ...teaser });
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status >= 500) console.error('[director]', redactError(e));
      sendError(
        res,
        status,
        status >= 500 && status !== 503 ? 'failed to render the teaser' : e.message,
        status === 503 ? 'install ffmpeg or set FFMPEG_PATH, then retry' : undefined,
      );
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'director' && parts[2] === 'teaser' && (method === 'GET' || method === 'HEAD')) {
    await serveTeaser(req, res, parts[3], method === 'HEAD');
    return true;
  }
  // Risk-aware model routing (#40): pick a cost/complexity tier for a task.
  if (parts.length === 2 && parts[1] === 'route' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');
    sendJson(res, 200, routeModel(body.message, body.context ?? {}));
    return true;
  }
  if (parts.length === 2 && parts[1] === 'route' && method === 'GET') { sendJson(res, 200, { models: listRouteableModels() }); return true; }

  // Runtime management endpoints (when distributed runtime is enabled)
  if (ctx.runtime) {
    if (parts.length === 2 && parts[1] === 'runtime' && method === 'GET') {
      sendJson(res, 200, ctx.runtime.getStatus()); return true;
    }
    if (parts.length === 3 && parts[1] === 'runtime' && parts[2] === 'status' && method === 'GET') {
      sendJson(res, 200, ctx.runtime.getStatus()); return true;
    }
    if (parts.length === 3 && parts[1] === 'runtime' && parts[2] === 'cluster' && method === 'GET') {
      sendJson(res, 200, ctx.clusterManager?.getStatus() ?? {}); return true;
    }
    if (parts.length === 2 && parts[1] === 'runtime' && parts[2] === 'cluster' && parts[3] === 'scale' && method === 'POST') {
      const body = await readJson(req);
      const target = Number(body?.target ?? 0);
      if (target > 0) {
        const status = await ctx.clusterManager?.scale(target);
        sendJson(res, 200, status);
      } else {
        sendError(res, 422, 'target required');
      }
      return true;
    }
    if (parts.length === 3 && parts[1] === 'runtime' && parts[2] === 'namespaces' && method === 'GET') {
      sendJson(res, 200, { namespaces: ctx.namespaceManager.listNamespaces() }); return true;
    }
    if (parts.length === 3 && parts[1] === 'runtime' && parts[2] === 'namespaces' && method === 'POST') {
      const body = await readJson(req);
      if (!body?.id) return sendError(res, 422, 'namespace id required');
      const ns = await ctx.namespaceManager.createNamespace(body.id, body.config ?? {});
      sendJson(res, 201, ns); return true;
    }
    if (parts.length === 4 && parts[1] === 'runtime' && parts[2] === 'namespaces' && method === 'GET') {
      const ns = ctx.namespaceManager.getNamespace(parts[3]);
      if (!ns) return sendError(res, 404, 'namespace not found');
      sendJson(res, 200, ns); return true;
    }
    if (parts.length === 4 && parts[1] === 'runtime' && parts[2] === 'namespaces' && method === 'DELETE') {
      const result = await ctx.namespaceManager.deleteNamespace(parts[3]);
      sendJson(res, 200, result); return true;
    }
    if (parts.length === 5 && parts[1] === 'runtime' && parts[2] === 'namespaces' && parts[4] === 'suspend' && method === 'POST') {
      ctx.namespaceManager.suspendNamespace(parts[3]);
      sendJson(res, 200, { suspended: true, namespace: parts[3] }); return true;
    }
    if (parts.length === 5 && parts[1] === 'runtime' && parts[2] === 'namespaces' && parts[4] === 'resume' && method === 'POST') {
      ctx.namespaceManager.resumeNamespace(parts[3]);
      sendJson(res, 200, { resumed: true, namespace: parts[3] }); return true;
    }
    if (parts.length === 3 && parts[1] === 'runtime' && parts[2] === 'health' && method === 'GET') {
      sendJson(res, 200, ctx.healthEndpoint.getHealth()); return true;
    }
  }
  // Public listing is builder-scoped (same as MCP): planner-only tools
  // (deep_research, dispatch) are not advertised to unauthenticated callers.
  if (parts.length === 2 && parts[1] === 'tools' && method === 'GET') { sendJson(res, 200, { tools: listToolsForRole('builder'), video: VIDEO_ENABLED }); return true; }
  if (parts.length === 2 && parts[1] === 'skills' && method === 'GET') {
    const skills = await loadSkills(undefined, { store: ctx.store });
    sendJson(res, 200, { skills: skills.map(publicSkill) }); return true;
  }
  if (parts.length === 3 && parts[1] === 'skills' && method === 'GET') {
    const skill = (await loadSkills(undefined, { store: ctx.store })).find((s) => s.id === parts[2] || s.name === parts[2]);
    if (!skill) return sendError(res, 404, 'skill not found');
    sendJson(res, 200, { ...publicSkill(skill), body: skill.body }); return true;
  }

  // Creative video extension (#video), mounted only when VILLAGE_VIDEO=1.
  if (parts[1] === 'video') {
    if (!VIDEO_ENABLED) { sendError(res, 404, 'video extension disabled', 'start with VILLAGE_VIDEO=1'); return true; }
    await handleVideo(req, res, url, ctx, user);
    return true;
  }

  if (parts.length === 2 && parts[1] === 'conversations') {
    if (method === 'GET') { sendJson(res, 200, { conversations: ctx.store.listConversations(user) }); return true; }
    if (method === 'POST') {
      const body = await readJson(req);
      const csm = makeCrossSessionMemory(ctx.store, user);
      await csm.load();
      const context = await csm.contextSummary();
      const c = await ctx.store.createConversation({ agentId: body.agentId ?? 'planner', title: body.title, user, provider: body.provider, context });
      sendJson(res, 201, c); return true;
    }
  }
  if (parts.length === 3 && parts[1] === 'conversations' && method === 'GET') {
    const c = ctx.store.getConversation(parts[2]);
    if (!c) return sendError(res, 404, 'not found');
    if (ownerOf(c) !== user) return sendError(res, 403, 'forbidden');
    sendJson(res, 200, c); return true;
  }
  if (parts.length === 4 && parts[1] === 'conversations' && parts[3] === 'fork' && method === 'POST') {
    const conversation = ctx.store.getConversation(parts[2]);
    if (!conversation) return sendError(res, 404, 'conversation not found');
    if (conversation.user !== user) return sendError(res, 403, 'forbidden');
    sendJson(res, 201, await ctx.store.forkConversation(parts[2], { user }));
    return true;
  }
  if (parts.length === 4 && parts[1] === 'conversations' && parts[3] === 'chat' && method === 'POST') {
    await handleChat(req, res, parts[2], ctx, user); return true;
  }

  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'cancel' && method === 'POST') {
    const owned = ownedRun(ctx, parts[2], user);
    if (owned.error) return sendError(res, ...owned.error);
    const ac = ctx.aborts.get(parts[2]);
    if (!ac) return sendError(res, 409, `run is ${owned.run.status}`);
    ctx.metrics.inc('cancels');
    ac.abort();
    sendJson(res, 200, { cancelled: true }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'suspend' && method === 'POST') {
    const owned = ownedRun(ctx, parts[2], user);
    if (owned.error) return sendError(res, ...owned.error);
    const run = owned.run;
    if (run.status !== 'running') return sendError(res, 409, `run is ${run.status}`);
    run.status = 'suspended';
    await ctx.store.save();
    ctx.metrics.inc('cancels');
    ctx.writers.get(parts[2])?.('suspended', { type: 'suspended', runId: parts[2] });
    sendJson(res, 200, { suspended: true, run }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'checkpoints' && method === 'GET') {
    const owned = ownedRun(ctx, parts[2], user);
    if (owned.error) return sendError(res, ...owned.error);
    sendJson(res, 200, { run: owned.run, checkpoints: ctx.store.listCheckpoints(parts[2]) }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'events' && method === 'GET') {
    const owned = ownedRun(ctx, parts[2], user);
    if (owned.error) return sendError(res, ...owned.error);
    sendJson(res, 200, { run: owned.run, events: ctx.store.listEvents(parts[2]) }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'resume' && method === 'POST') {
    await handleResume(req, res, parts[2], ctx, user); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'export' && method === 'GET') {
    const owned = ownedRun(ctx, parts[2], user);
    if (owned.error) return sendError(res, ...owned.error);
    const run = owned.run;
    const conv = ctx.store.getConversation(run.conversationId);
    // Redact secrets from the export body before signing (#11/#20). The
    // signature covers the redacted content so it stays verifiable.
    const safe = redact({ run, conversation: conv, events: ctx.store.listEvents(parts[2]) });
    let signed;
    try { signed = signExport(safe); }
    catch (e) { return sendError(res, 503, e.message); }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="run-${parts[2]}.json"` });
    res.end(JSON.stringify(signed, null, 2));
    return true;
  }

  if (parts.length === 2 && parts[1] === 'memory' && method === 'GET') {
    sendJson(res, 200, { memories: ctx.archivist.list({ user }) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'export' && method === 'GET') {
    const body = JSON.stringify(ctx.archivist.exportMemory({ user }), null, 2);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="agent-village-memory.json"' });
    res.end(body);
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && (method === 'PATCH' || method === 'DELETE')) {
    const id = parts[2];
    if (method === 'DELETE') {
      const removed = await ctx.archivist.forget(id, { user });
      if (!removed) return sendError(res, 404, 'memory not found');
      sendJson(res, 200, { deleted: true, id });
      return true;
    }
    const body = await readJson(req);
    try {
      sendJson(res, 200, await ctx.archivist.update(id, body, { user }));
    } catch (e) {
      sendError(res, e.code === 'UNSAFE_MEMORY' ? 422 : 404, e.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'retrieve' && method === 'GET') {
    const archivist = new Archivist(ctx.store);
    const q = url.searchParams.get('q') ?? '';
    const results = archivist.retrieve(q, { user });
    sendJson(res, 200, { results: results.map((r) => ({ id: r.memory.id, type: r.memory.type ?? 'episodic', text: r.memory.text, score: Number(r.score.toFixed(3)), relevance: Number(r.relevance.toFixed(3)), recency: Number(r.recency.toFixed(3)), importance: r.memory.importance, provenance: r.memory.provenance ?? [], derivedFrom: r.memory.derivedFrom ?? [], stale: Boolean(r.stale), staleReasons: r.staleReasons ?? [] })) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'consolidate' && method === 'POST') {
    const archivist = new Archivist(ctx.store);
    sendJson(res, 200, await archivist.consolidate({ user }));
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'reflect' && method === 'POST') {
    const provider = defaultProvider();
    try {
      const result = await ctx.archivist.reflect({ user, llm: { chatStream, chatStreamWithFallback, providerChain }, provider });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 200, { skipped: true, reason: err.message });
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'stats' && method === 'GET') {
    sendJson(res, 200, ctx.archivist.stats({ user }));
    return true;
  }

  /* --- town: wants board --- */
  if (parts.length === 2 && parts[1] === 'wants' && method === 'GET') {
    const status = url.searchParams.get('status') ?? 'open';
    sendJson(res, 200, { wants: ctx.wants.list({ status }) });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'wants' && method === 'POST') {
    const idemKey = idempotencyKey(req, user, 'wants');
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const body = await readJson(req);
    try {
      const want = ctx.wants.post({ ...body, user });
      if (idemKey) idempotencySet(idemKey, 201, want);
      sendJson(res, 201, want);
    } catch (e) {
      sendError(res, 422, e.message);
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'claim' && method === 'POST') {
    try {
      sendJson(res, 200, ctx.wants.claim(parts[2], { by: 'citizen' }));
    } catch (e) {
      sendError(res, 409, e.message);
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'fulfill' && method === 'POST') {
    const body = await readJson(req);
    try {
      sendJson(res, 200, ctx.wants.fulfill(parts[2], { by: body.agent ?? 'citizen', result: body.result ?? '' }));
    } catch (e) {
      sendError(res, 409, e.message);
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'cancel' && method === 'POST') {
    try {
      sendJson(res, 200, ctx.wants.cancel(parts[2], { user }));
    } catch (e) {
      sendError(res, 409, e.message);
    }
    return true;
  }

  /* --- town: god mode + world events --- */
  if (parts.length === 2 && parts[1] === 'godmode' && method === 'POST') {
    const idemKey = idempotencyKey(req, user, 'godmode');
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const body = await readJson(req);
    try {
      const result = ctx.god.act({ ...body, user });
      if (idemKey) idempotencySet(idemKey, 201, result);
      sendJson(res, 201, result);
    } catch (e) {
      sendError(res, 422, e.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'world' && parts[2] === 'events' && method === 'GET') {
    sendJson(res, 200, { events: ctx.god.list({ limit: 100 }) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'world' && parts[2] === 'stream' && method === 'GET') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // Track a cursor into the append-only world log rather than the last
    // timestamp: several events can share a millisecond, and a `ts > last`
    // filter would silently drop all but the first of them.
    let cursor = 0;
    const flush = () => {
      const world = ctx.store.data.world ?? [];
      if (world.length < cursor) cursor = 0; // world was reset/replaced
      for (; cursor < world.length; cursor++) {
        const e = world[cursor];
        try { res.write(`event: world_event\ndata: ${JSON.stringify(e)}\n\n`); }
        catch { return; }
      }
    };
    flush();
    const timer = setInterval(flush, 2000);
    // `req` 'close' can fire when the request body is consumed, which for a
    // GET is immediately; `res` 'close' tracks the actual response lifetime.
    res.on('close', () => clearInterval(timer));
    return true;
  }

  /* --- town: chronicle, stats, tick --- */
  if (parts.length === 2 && parts[1] === 'chronicle' && method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end(ctx.chronicle.build({ user }));
    return true;
  }
  if (parts.length === 3 && parts[1] === 'town' && parts[2] === 'stats' && method === 'GET') {
    sendJson(res, 200, ctx.town.stats());
    return true;
  }
  if (parts.length === 3 && parts[1] === 'town' && parts[2] === 'tick' && method === 'POST') {
    const idemKey = idempotencyKey(req, user, 'town-tick');
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const result = ctx.town.tick({ user });
    if (idemKey) idempotencySet(idemKey, 200, result);
    sendJson(res, 200, result);
    return true;
  }

  /* --- Genesis: versioned capability registry --- */
  if (parts.length === 2 && parts[1] === 'capabilities' && method === 'GET') {
    const status = url.searchParams.get('status') ?? undefined;
    sendJson(res, 200, { capabilities: ctx.capabilities.list({ status }) });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'capabilities' && method === 'POST') {
    const body = await readJson(req);
    try {
      const capability = await ctx.capabilities.propose(body, { createdBy: user });
      sendJson(res, 201, capability);
    } catch (error) {
      sendError(res, error.code === 'CAPABILITY_EXISTS' ? 409 : 422, error.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'capabilities' && method === 'GET') {
    const capability = ctx.capabilities.get(decodeURIComponent(parts[2]));
    if (!capability) return sendError(res, 404, 'capability not found');
    sendJson(res, 200, capability);
    return true;
  }

  /* --- Genesis: persistent citizen identities and approved skill assignments --- */
  if (parts.length === 2 && parts[1] === 'citizens' && method === 'GET') {
    sendJson(res, 200, { citizens: ctx.citizens.list({ owner: user }) });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'citizens' && method === 'POST') {
    const body = await readJson(req);
    try {
      const citizen = await ctx.citizens.create(body, { owner: user });
      sendJson(res, 201, citizen);
    } catch (error) {
      sendError(res, error.code === 'CITIZEN_EXISTS' ? 409 : 422, error.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'citizens' && method === 'GET') {
    const citizen = ctx.citizens.get(decodeURIComponent(parts[2]), { owner: user });
    if (!citizen) return sendError(res, 404, 'citizen not found');
    sendJson(res, 200, citizen);
    return true;
  }
  if (parts.length === 4 && parts[1] === 'citizens' && parts[3] === 'skills' && method === 'GET') {
    const citizen = ctx.citizens.get(decodeURIComponent(parts[2]), { owner: user });
    if (!citizen) return sendError(res, 404, 'citizen not found');
    sendJson(res, 200, { skills: Object.values(citizen.skills) });
    return true;
  }
  if (parts.length === 4 && parts[1] === 'citizens' && parts[3] === 'skills' && method === 'POST') {
    const body = await readJson(req);
    try {
      const result = await ctx.citizens.assignApprovedSkill(
        decodeURIComponent(parts[2]),
        body.capabilityId,
        { owner: user, assignedBy: user },
      );
      sendJson(res, 201, result);
    } catch (error) {
      const status = error.code === 'CITIZEN_NOT_FOUND' ? 404
        : error.code === 'CAPABILITY_NOT_APPROVED' ? 409
          : error.code === 'SKILL_ALREADY_ASSIGNED' ? 409 : 422;
      sendError(res, status, error.message);
    }
    return true;
  }

  // Academy: public practice curriculum, owner-scoped durable progress.
  // Never writes capability assignments, signed evidence, memory or model routing.
  if (parts[1] === 'citizens' && parts[3] === 'academy') {
    const citizenId = decodeURIComponent(parts[2]);
    if (parts.length === 4 && method === 'GET') {
      return sendJson(res, 200, await ctx.academy.overview(user, citizenId, 'manual', url.searchParams.get('curriculum') ?? undefined));
    }
    if (parts[4] === 'model') {
      if (parts.length === 5 && method === 'GET') return sendJson(res, 200, await ctx.academy.overview(user, citizenId, 'model', url.searchParams.get('curriculum') ?? undefined));
      if (parts.length !== 7 || method !== 'POST') return sendError(res, 404, 'Unknown model practice endpoint');
      const topicId = decodeURIComponent(parts[5]);
      const action = parts[6];
      if (!['start', 'attempt', 'discard'].includes(action)) return sendError(res, 404, 'Unknown model practice action');
      const body = await readJson(req, 8192);
      if (action === 'start') {
        if (Object.keys(body).length) return sendError(res, 422, 'Start accepts an empty JSON object');
        return sendJson(res, 200, await ctx.academy.start(user, citizenId, topicId, 'model'));
      }
      if (Object.keys(body).length !== 1 || typeof body.questionId !== 'string' || body.questionId.length > 64) {
        return sendError(res, 422, 'Provide only questionId');
      }
      if (action === 'discard') return sendJson(res, 200, await ctx.academy.discardModel(user, citizenId, topicId, body.questionId));
      if (ctx.draining || ctx.killSwitch || ctx.aborts.size >= MAX_ACTIVE_RUNS) return sendError(res, 503, 'Model practice unavailable');
      const ac = new AbortController();
      // Unique key, so a duplicate request cannot remove the original controller.
      const key = 'academy:' + crypto.randomUUID();
      ctx.aborts.set(key, ac);
      const closed = () => { if (!res.writableEnded) ac.abort(); };
      res.on('close', closed);
      try {
        const result = await ctx.academy.attemptModel(user, citizenId, topicId, body.questionId, {
          signal: ac.signal, allowed: () => !ctx.draining && !ctx.killSwitch,
        });
        if (!res.destroyed) return sendJson(res, 200, result);
        return true;
      } finally {
        res.off('close', closed);
        ctx.aborts.delete(key);
      }
    }
    if (parts.length === 6 && method === 'POST' && ['start', 'submit'].includes(parts[5])) {
      const body = await readJson(req, 8192);
      const topicId = decodeURIComponent(parts[4]);
      if (parts[5] === 'start') {
        if (Object.keys(body).length) return sendError(res, 422, 'Start accepts an empty JSON object');
        return sendJson(res, 200, await ctx.academy.start(user, citizenId, topicId));
      }
      if (Object.keys(body).length !== 2 || !Object.hasOwn(body, 'questionId') || !Object.hasOwn(body, 'answer')) {
        return sendError(res, 422, 'Submit accepts only questionId and answer');
      }
      return sendJson(res, 200, await ctx.academy.submit(user, citizenId, topicId, body.questionId, body.answer));
    }
    return sendError(res, 404, 'Unknown Academy endpoint');
  }

  if (parts.length === 2 && parts[1] === 'knowledge') {
    if (method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      if (!q) return sendJson(res, 200, { all: ctx.store.listMemories(user) });
      sendJson(res, 200, { results: ctx.memory.search(q, { k: 10, user }) }); return true;
    }
    if (method === 'POST') {
      const body = await readJson(req);
      if (typeof body.text !== 'string' || !body.text.trim()) return sendError(res, 422, 'text required');
      const m = await ctx.memory.add(body.text.trim(), body.tags ?? [], user);
      sendJson(res, 201, m); return true;
    }
  }

  if (parts.length === 2 && parts[1] === 'feedback' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.text !== 'string' || !body.text.trim()) return sendError(res, 422, 'text required');
    const m = await ctx.memory.add(`[feedback] ${body.text.trim()}`, body.tags ?? [], user);
    sendJson(res, 201, m); return true;
  }

  // King: exception-only gate (21 CFR §11.50 signature + budget breaker).
  if (parts.length === 4 && parts[1] === 'king' && parts[2] === 'approve' && method === 'POST') {
    const body = await readJson(req);
    try {
      const record = ctx.king.approve({
        requestId: parts[3],
        artifactHash: body.artifactHash,
        meaning: body.meaning,
        approver: body.approver,
      });
      sendJson(res, 200, record);
    } catch (e) {
      sendJson(res, 422, { error: e.message });
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'king' && parts[2] === 'pending' && method === 'GET') {
    sendJson(res, 200, {
      pending: [...ctx.king.approvals.values()],
      spent: ctx.king.spent,
      tripped: ctx.king.tripped,
    });
    return true;
  }
  // Review Council (Customer Intelligence): read-only simulated-customer and
  // reviewer panel. GET describes the panel; POST /run executes the
  // deterministic offline probe and returns evidence-backed findings.
  if (parts.length === 2 && parts[1] === 'review-council' && method === 'GET') {
    sendJson(res, 200, { customers: CUSTOMER_PROFILES, reviewers: REVIEWER_ROLES, tasks: CORE_TASKS, rule: 'No criticism without evidence. No improvement without verification. No success claim without measurement.' });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'review-council' && parts[2] === 'run' && method === 'POST') {
    const report = await new ReviewCouncil({ root: HERE }).report();
    sendJson(res, 200, report);
    return true;
  }

  // City stats: departments + head health + king state.
  if (parts.length === 3 && parts[1] === 'city' && parts[2] === 'stats' && method === 'GET') {
    sendJson(res, 200, ctx.metropolis?.stats() ?? { heads: {}, spent: 0, tripped: false });
    return true;
  }

  sendError(res, 404, 'not found');
  return true;
}

async function handleChat(req, res, conversationId, ctx, user) {
  const conversation = ctx.store.getConversation(conversationId);
  if (!conversation) return sendError(res, 404, 'conversation not found');
  if (ownerOf(conversation) !== user) return sendError(res, 403, 'forbidden');

  // Idempotency (#8): a reused Idempotency-Key must not trigger a second run.
  // Chat is a stream, so we refuse the duplicate with 409 + the original run id.
  const idemKey = idempotencyKey(req, user, `chat:${conversationId}`);
  if (idemKey) {
    const c = idempotencyGet(idemKey);
    if (c) return sendError(res, 409, 'duplicate request (idempotency key already used)', `original run: ${c.body?.runId ?? 'unknown'}`);
  }

  const body = await readJson(req);
  if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');
  if (body.message.length > MAX_MESSAGE) return sendError(res, 422, `message exceeds ${MAX_MESSAGE} characters`);

  const requestedProvider = body.provider ?? conversation.provider;
  const routing = routeModel(body.message, requestedProvider ? { forceProvider: requestedProvider } : {});
  if (!routing.provider) return sendError(res, routing.reason === 'approved_providers_temporarily_unavailable' ? 503 : 422, 'no eligible provider under hosted free-only policy');
  ctx.metrics.inc('chats');
  await ctx.store.appendMessage(conversationId, { role: 'user', content: body.message });

  const provider = routing.provider;
  const run = ctx.store.createRun({ conversationId, provider, user, mission: body.message });
  if (idemKey) idempotencySet(idemKey, 200, { runId: run.id, status: 'streaming' });
  await streamRun(req, res, { ctx, user, conversationId, runId: run.id, message: body.message, provider, resume: false });
}

// Resume (#1): continue an interrupted/failed run from its last completed
// checkpoint. Reuses the run id and conversation; skips phases that already
// checkpointed (so side-effecting tools never re-run) and re-emits their
// cached outputs as events.
async function handleResume(req, res, runId, ctx, user) {
  const owned = ownedRun(ctx, runId, user);
  if (owned.error) return sendError(res, ...owned.error);
  const run = owned.run;
  const conversation = ctx.store.getConversation(run.conversationId);
  if (!conversation) return sendError(res, 404, 'conversation not found');
  if (ownerOf(conversation) !== user) return sendError(res, 403, 'forbidden');
  if (run.status === 'running') return sendError(res, 409, 'run is still in progress');

  // Recover the original request from the conversation's last user message.
  const lastUser = [...conversation.messages].reverse().find((m) => m.role === 'user');
  if (!lastUser?.content) return sendError(res, 422, 'no user message to resume');

  ctx.metrics.inc('chats');
  // Reset the run to running; prior events/checkpoints are preserved, but a
  // stale terminal error must not linger on the resumed run.
  run.status = 'running';
  delete run.error;
  delete run.finishedAt;
  await ctx.store.save();
  await streamRun(req, res, { ctx, user, conversationId: run.conversationId, runId, message: run.mission || lastUser.content, provider: run.provider ?? defaultProvider(), resume: true });
}

// Shared SSE streaming for a run (new or resumed). Wires the abort controller,
// pumps orchestrate() events to the client, and finalizes run status.
async function streamRun(req, res, { ctx, user, conversationId, runId, message, provider, resume }) {
  const ac = new AbortController();
  ctx.aborts.set(runId, ac);

  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Run-Id': runId, 'X-SSE-Schema': String(SSE_SCHEMA_VERSION) });

  let closed = false;
  let suspended = false;
  let lastPhase = 'queued';

  // SSE backpressure (#SSE-001): per-client byte budget (~256 KiB). A slow
  // consumer that never drains would otherwise grow the Node write buffer
  // without bound. Drop-oldest past the budget; clients resume via
  // Last-Event-ID replay on reconnect.
  const WRITE_BUDGET = 256 * 1024;
  const DRAIN_TIMEOUT_MS = 5000;

  // SSE event IDs (#3): every persisted event carries the store's monotonic
  // `seq` as its `id:`. A reconnect with Last-Event-ID therefore resumes
  // exactly where the client stopped; SSE-only liveness heartbeats carry no
  // id and never advance the replay cursor. Client disconnect aborts the
  // orchestrator so a dead browser does not keep burning provider budget.
  const emit = async (event, data, id) => {
    if (closed) return;
    const idLine = id == null ? '' : `id: ${id}\n`;
    const frame = `${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

    // Drop-oldest: if the client's write buffer is already over budget, skip
    // this frame. The client can resume via Last-Event-ID replay on reconnect.
    if (res.writableLength > WRITE_BUDGET) return;

    try {
      const ok = res.write(frame);
      if (!ok) {
        // Slow consumer: wait for the buffer to drain, with a laggard timeout.
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('sse drain timeout')), DRAIN_TIMEOUT_MS);
          const onDrain = () => { clearTimeout(timer); resolve(); };
          const onError = () => { clearTimeout(timer); reject(new Error('sse stream error')); };
          res.once('drain', onDrain);
          res.once('error', onError);
        });
      }
    } catch {
      closed = true;
      try { ac.abort(); } catch { /* already closed */ }
    }
  };
  res.on('close', () => {
    if (closed || res.writableEnded) return;
    closed = true;
    try { ac.abort(); } catch { /* already closed */ }
  });

  // Replay missed events on reconnect (#3) BEFORE emitting any new event, so
  // the client's replay cursor moves forward monotonically. A live `run_id`
  // marker follows the replay but carries no id and is not persisted; sending
  // a freshly persisted run_id first would give the client a high id followed
  // by the lower ids it actually missed.
  const lastEventId = Number(req.headers['last-event-id']);
  const replaying = Number.isInteger(lastEventId) && lastEventId > 0;
  if (replaying) {
    for (const e of ctx.store.listEvents(runId)) {
      if (e.seq <= lastEventId) continue;
      await emit(e.type, e, e.seq);
      if (closed) break;
    }
    await emit('run_id', { runId, schemaVersion: SSE_SCHEMA_VERSION, resumedFrom: lastEventId });
  } else {
    const runEvent = ctx.store.appendEvent(runId, { type: 'run_id', runId, schemaVersion: SSE_SCHEMA_VERSION });
    // Keep the live payload backward compatible (`runId` first); replay sends
    // the persisted record, which also carries `type` and `seq`.
    await emit('run_id', { runId, schemaVersion: SSE_SCHEMA_VERSION, seq: runEvent.seq }, runEvent.seq);
  }
  ctx.writers.set(runId, emit);

  // Heartbeat (DUR-030): the orchestrator persists a heartbeat per event; the
  // SSE stream also emits one every 15s so a client can distinguish a long
  // model call from a dead connection.
  const heartbeat = setInterval(() => {
    const at = Date.now();
    ctx.store.heartbeat?.(runId, { phase: lastPhase });
    emit('heartbeat', { runId, phase: lastPhase, at });
  }, 15_000);
  heartbeat.unref?.();

  try {
    for await (const evt of orchestrate({ message, provider, user, store: ctx.store, conversationId, runId, signal: ac.signal, resume })) {
      if (evt.phase) lastPhase = evt.phase;
      await emit(evt.type, evt, evt.seq);
      if (evt.type === 'suspended') suspended = true;
      if (evt.type === 'security_decision' && (evt.decision.verdict === 'deny')) ctx.metrics.inc('securityDenials');
      if (evt.type === 'critique' && evt.verdict.overall === 'reject') ctx.metrics.inc('criticRejects');
      if (evt.type === 'message_end') await ctx.store.appendMessage(conversationId, { role: 'agent', agentId: evt.agentId, content: evt.content });
    }
    await ctx.store.finishRun(runId, { status: suspended ? 'suspended' : 'ok' });
  } catch (err) {
    if (err.name === 'AbortError') {
      const status = ctx.draining ? 'interrupted' : 'cancelled';
      const failure = classifyFailure({ type: status, message: err.message });
      const record = ctx.store.appendEvent(runId, { type: status, runId, status, failure });
      await emit(status, record, record.seq);
      await ctx.store.finishRun(runId, { status });
    }
    else {
      console.error('[chat]', err);
      const failure = classifyFailure(err);
      const record = ctx.store.appendEvent(runId, { type: 'error', runId, message: err.message, failure });
      await emit('error', record, record.seq);
      await ctx.store.finishRun(runId, { status: 'error', error: err.message });
    }
  } finally {
    clearInterval(heartbeat);
    ctx.writers.delete(runId);
    ctx.aborts.delete(runId);
    if (!closed) { try { res.end(); } catch {} }
  }
}

const SSE_HEADERS = { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' };

function partsText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
}

async function newRun(ctx, user, title, conversationId) {
  const existing = conversationId ? ctx.store.getConversation(conversationId) : null;
  const conversation = existing && (existing.user ?? 'anon') === user
    ? existing
    : await ctx.store.createConversation({ agentId: 'village', title, user });
  const run = ctx.store.createRun({ conversationId: conversation.id, provider: defaultProvider(), user });
  return { conversation, run };
}

// A2A: JSON-RPC 2.0 over HTTP. Supports message/send, message/stream (SSE),
// tasks/get, and tasks/cancel. Task artifacts are the pipeline's final answer.
async function handleA2A(req, res, ctx, user) {
  const body = await readJson(req);
  const id = body?.id ?? null;
  const method = body?.method;
  const ok = (result) => sendJson(res, 200, { jsonrpc: '2.0', id, result });
  const fail = (code, message) => sendJson(res, 200, { jsonrpc: '2.0', id, error: { code, message } });
  const requestedVersion = body?.params?.version;
  if (requestedVersion && requestedVersion !== '1.0') return fail(-32602, `unsupported protocol version: ${requestedVersion} (server supports A2A 1.0)`);

  if (method === 'tasks/get') {
    const owned = ownedRun(ctx, body?.params?.id, user);
    if (owned.error) return fail(owned.error[0] === 403 ? -32003 : -32001, owned.error[1]);
    const run = owned.run;
    const state = run.status === 'ok' ? 'completed' : run.status === 'error' ? 'failed' : run.status === 'cancelled' ? 'canceled' : 'working';
    return ok({ kind: 'task', id: run.id, contextId: run.conversationId, status: { state } });
  }
  if (method === 'tasks/cancel') {
    const owned = ownedRun(ctx, body?.params?.id, user);
    if (owned.error) return fail(owned.error[0] === 403 ? -32003 : -32001, owned.error[1]);
    const ac = ctx.aborts.get(body?.params?.id);
    if (ac) ac.abort();
    return ok({ kind: 'task', id: body?.params?.id, status: { state: 'canceled' } });
  }
  if (method !== 'message/send' && method !== 'message/stream') return fail(-32601, `method not found: ${method}`);

  const message = partsText(body?.params?.message?.parts);
  if (!message) return fail(-32602, 'message.parts[].text required');

  const { conversation, run } = await newRun(ctx, user, 'a2a', body?.params?.message?.contextId);
  const ac = new AbortController();
  ctx.aborts.set(run.id, ac);

  if (method === 'message/send') {
    let final = '';
    try {
      for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
        if (evt.type === 'message_end') final = evt.content;
      }
      await ctx.store.finishRun(run.id, { status: 'ok' });
      ctx.aborts.delete(run.id);
      return ok({
        kind: 'task', id: run.id, contextId: conversation.id,
        status: { state: 'completed' },
        artifacts: [{ artifactId: `artifact-${run.id}`, parts: [{ kind: 'text', text: final }] }],
      });
    } catch (e) {
      await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
      ctx.aborts.delete(run.id);
      return fail(-32603, e.message);
    }
  }

  res.writeHead(200, SSE_HEADERS);
  const write = (result) => { try { res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`); } catch { /* client gone */ } };
  write({ kind: 'task', id: run.id, contextId: conversation.id, status: { state: 'working' } });
  let final = '';
  try {
    for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
      if (evt.type === 'phase') write({ kind: 'status-update', taskId: run.id, final: false, status: { state: 'working', message: { role: 'agent', parts: [{ kind: 'text', text: `${evt.phase}:${evt.agentId ?? 'agent'}` }] } } });
      if (evt.type === 'message_end') final = evt.content;
    }
    await ctx.store.finishRun(run.id, { status: 'ok' });
    if (final) write({ kind: 'artifact-update', taskId: run.id, artifact: { artifactId: `artifact-${run.id}`, parts: [{ kind: 'text', text: final }] } });
    write({ kind: 'status-update', taskId: run.id, final: true, status: { state: 'completed' } });
  } catch (e) {
    await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
    write({ kind: 'status-update', taskId: run.id, final: true, status: { state: 'failed', message: { role: 'agent', parts: [{ kind: 'text', text: e.message }] } } });
  } finally {
    ctx.aborts.delete(run.id);
    try { res.end(); } catch { /* closed */ }
  }
}

// AG-UI: one request in, one ordered stream of typed events out.
async function handleAgUi(req, res, ctx, user) {
  const body = await readJson(req);
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const lastUser = [...messages].reverse().find((m) => m?.role === 'user');
  const message = typeof body?.message === 'string' ? body.message : typeof lastUser?.content === 'string' ? lastUser.content : partsText(lastUser?.content);
  if (!message) return sendError(res, 422, 'message required');

  const { conversation, run } = await newRun(ctx, user, 'ag-ui');
  const threadId = body?.threadId ?? conversation.id;
  const ac = new AbortController();
  ctx.aborts.set(run.id, ac);
  res.writeHead(200, SSE_HEADERS);
  const send = (event) => { try { res.write(sseFrame(event)); } catch { /* closed */ } };

  send(runStarted(run.id, threadId));
  let messageId = `msg-${run.id}`;
  const agState = {};
  try {
    for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
      for (const e of toAgUiEvents(evt, { messageId, runId: run.id, threadId, state: agState })) send(e);
    }
    await ctx.store.finishRun(run.id, { status: 'ok' });
    send(runFinished(run.id, threadId));
  } catch (e) {
    await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
    send(runError(e.message, run.id, threadId));
  } finally {
    ctx.aborts.delete(run.id);
    try { res.end(); } catch { /* closed */ }
  }
}

// Video studio routes. Enabled with VILLAGE_VIDEO=1; the core server and all
// other routes are unaffected when it is off.
async function handleVideo(req, res, url, ctx, user) {
  const method = req.method;
  const seg = url.pathname.split('/').filter(Boolean).slice(2);
  const projects = await import('./lib/video/projects.mjs');
  const sources = await import('./lib/video/sources.mjs');
  const pipeline = await import('./lib/video/pipeline.mjs');
  const render = await import('./lib/video/render.mjs');

  if (seg[0] === 'capabilities' && method === 'GET') {
    sendJson(res, 200, { ...render.renderCapabilities(), ffmpeg: await render.ffmpegAvailable(), sourcing: sources.sourcingPolicy() });
    return;
  }
  if (seg[0] === 'plan' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');
    const plan = pipeline.fallbackPlan({ message: body.message, durationMs: body.durationMs ?? 15000 });
    sendJson(res, 200, { plan, checklist: pipeline.renderChecklist(), ffmpeg: await render.ffmpegAvailable() });
    return;
  }
  if (seg[0] === 'projects') {
    if (seg.length === 1 && method === 'GET') return sendJson(res, 200, { projects: projects.listProjects(ctx.store, user) });
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(req);
      const project = await projects.createProject(ctx.store, { user, title: body.title ?? 'Untitled edit', quality: body.quality ?? '1080p60' });
      return sendJson(res, 201, projects.projectSummary(project));
    }
    if (seg.length === 2 && method === 'GET') {
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      return sendJson(res, 200, { ...projects.projectSummary(project), timeline: project.timeline });
    }
    if (seg.length === 3 && seg[2] === 'assets' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try { sources.assertLicensedUrl(body.src); } catch (e) { return sendError(res, 422, e.message); }
      const asset = await projects.addAssetToProject(ctx.store, project, body);
      return sendJson(res, 201, asset);
    }
    if (seg.length === 3 && seg[2] === 'clips' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try {
        const clip = await projects.addClipToProject(ctx.store, project, body);
        return sendJson(res, 201, clip);
      } catch (e) { return sendError(res, 422, e.message); }
    }
    if (seg.length === 3 && seg[2] === 'watermark' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try {
        sources.assertWatermarkConsent({ consent: body.consent, consentId: body.consentId, sourceUrl: body.sourceUrl, authorizationEvidence: body.authorizationEvidence });
        const filter = sources.watermarkFilter({ mode: body.mode ?? 'delogo', box: body.box });
        const asset = await projects.addAssetToProject(ctx.store, project, { kind: 'video', src: body.sourceUrl, license: 'authorized', attribution: 'watermark-stripped source (authorized)', authorizationEvidence: String(body.authorizationEvidence ?? '').slice(0, 200) });
        asset.watermarkFilter = filter;
        asset.watermarkMode = body.mode ?? 'delogo';
        await projects.saveProject(ctx.store, project);
        await sources.recordWatermarkConsent(ctx.store, { user, sourceUrl: body.sourceUrl, consentId: body.consentId, authorizationEvidence: body.authorizationEvidence });
        return sendJson(res, 201, { assetId: asset.id, filter, license: 'authorized', disclaimer: 'Watermark removal requires verified rights to the underlying clip. You are responsible for the clip you use.' });
      } catch (e) { return sendError(res, 422, e.message); }
    }
    if (seg.length === 3 && seg[2] === 'render' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      const job = await projects.createJob(ctx.store, { projectId: project.id, user, kind: 'render' });
      await projects.updateJob(ctx.store, job.id, { status: 'running' });
      const root = fileURLToPath(new URL('media/renders/', import.meta.url));
      const target = resolve(root, body.outputPath ?? `${project.id}.mp4`);
      if (!target.startsWith(root)) {
        await projects.updateJob(ctx.store, job.id, { status: 'error', error: 'outputPath outside media/renders' });
        return sendError(res, 422, 'outputPath must stay inside media/renders');
      }
      try {
        const result = await render.renderTimeline(project.timeline, { outputPath: target });
        if (result.render === 'unsupported') {
          await projects.updateJob(ctx.store, job.id, { status: 'unsupported', result: { timeline: project.timeline } });
          return sendJson(res, 200, { jobId: job.id, render: 'unsupported', reason: result.reason, timeline: project.timeline });
        }
        const verify = await (await import('./lib/video/verify.mjs')).verifyRender(result.outputPath, project.timeline);
        if (!verify.ok && !verify.skipped) {
          await projects.updateJob(ctx.store, job.id, { status: 'error', error: `verification failed: ${verify.reasons.join('; ')}`, result: { outputPath: result.outputPath, durationMs: result.durationMs, verification: verify } });
          return sendJson(res, 200, { jobId: job.id, render: 'unverified', error: verify.reasons.join('; '), ...result, verification: verify });
        }
        const jobStatus = verify.ok ? 'done' : 'unverified';
        await projects.updateJob(ctx.store, job.id, { status: jobStatus, percent: 100, result: { outputPath: result.outputPath, durationMs: result.durationMs, verification: verify } });
        return sendJson(res, 200, { jobId: job.id, render: verify.ok ? 'ok' : 'unverified', ...result, verification: verify });
      } catch (e) {
        await projects.updateJob(ctx.store, job.id, { status: 'error', error: e.message });
        return sendError(res, 500, e.message);
      }
    }
  }
  if (seg[0] === 'episode' && seg.length === 2 && seg[1] === 'create' && method === 'POST') {
    const body = await readJson(req, 256 * 1024);
    if (typeof body.audio_script !== 'string' || !body.audio_script.trim()) return sendError(res, 422, 'audio_script required');
    const shotPlan = await import('./lib/video/story/shot-plan.mjs');
    const worldBible = await import('./lib/video/story/world-bible.mjs');
    const episodeToProps = await import('./lib/video/story/episode-to-props.mjs');
    const bible = worldBible.makeWorldBible();
    const charList = Array.isArray(body.characters) ? body.characters : [
      { id: 'metri', color: '#14b8a6', face_texture: 'neutral' },
      { id: 'critic_1', color: '#ef4444', face_texture: 'smug' },
    ];
    for (const c of charList) bible.upsertCharacter(c.id, c);
    const planner = new shotPlan.ShotPlanner(bible);
    const result = planner.buildEpisode({ title: body.title ?? 'In This City', audio_script: body.audio_script, characters: charList, townId: body.townId ?? 'metropolis_1', location: body.location ?? 'town-square' });
    if (!result.episode) {
      return sendError(res, 422, `episode validation failed: ${result.validation.errors.map((e) => e.message).join('; ')}`);
    }
    const props = episodeToProps.episodeToProps(result.episode, { world: { town: body.townId ?? 'metropolis_1', location: body.location ?? 'town-square' } });
    if (!props.renderReady) return sendError(res, 422, 'episode is not render-ready');
    return sendJson(res, 201, { episode: props.episode, totalFrames: props.totalFrames, durationSec: props.durationSec, renderReady: props.renderReady, shots: result.shots });
  }
  if (seg[0] === 'episode' && seg.length === 2 && seg[1] === 'render' && method === 'POST') {
    const body = await readJson(req, 1024 * 1024);
    const episode = body.episode;
    if (!episode || !Array.isArray(episode.scenes) || episode.scenes.length === 0) return sendError(res, 422, 'episode with scenes is required');
    const episodeToProps = await import('./lib/video/story/episode-to-props.mjs');
    const props = episodeToProps.episodeToProps(episode);
    if (!props.renderReady) return sendError(res, 422, 'episode is not render-ready');
    const { join, dirname } = await import('node:path');
    const { mkdir } = await import('node:fs/promises');
    const { spawn } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const repoRoot = fileURLToPath(new URL('.', import.meta.url));
    const videoThreeDir = join(repoRoot, 'workers/video-three');
    const propsPath = join(videoThreeDir, body.propsPath ?? 'episode.props.json');
    const outputPath = join(videoThreeDir, 'out', body.outputPath ?? 'episode.mp4');
    await mkdir(join(videoThreeDir, 'out'), { recursive: true });
    await episodeToProps.writeEpisodeProps(props.episode, propsPath);
    const result = await new Promise((resolvePromise, reject) => {
      let settled = false;
      let stderr = '';
      const child = spawn('npx', ['remotion', 'render', 'src/index.tsx', 'Video', outputPath, '--props', body.propsPath ?? 'episode.props.json'], {
        cwd: videoThreeDir,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, NODE_ENV: 'production' },
      });
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 30 * 60 * 1000);
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
      child.on('error', (err) => { clearTimeout(timer); reject(new Error(`remotion render spawn failed: ${err.message}`)); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolvePromise({ render: 'ok', outputPath, totalFrames: props.totalFrames, durationSec: props.durationSec });
        else reject(new Error(`remotion render exited ${code}: ${stderr.slice(-1500)}`));
      });
    });
    return sendJson(res, 200, result);
  }
  if (seg[0] === 'jobs' && seg.length === 2 && method === 'GET') {
    const job = projects.getJob(ctx.store, seg[1]);
    if (!job || (user && job.user !== user)) return sendError(res, 404, 'job not found');
    return sendJson(res, 200, job);
  }
  sendError(res, 404, 'not found');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { server, store, ctx, runtime } = await createApp();
  try {
    await store.load();
  } catch (e) {
    // A corrupt file is already preserved by Store.load. Refusing to boot
    // forever is worse than starting with an empty store; a version mismatch,
    // by contrast, must abort so a newer schema is never overwritten.
    if (e.code !== 'STORE_CORRUPT') throw e;
    console.error(`[server] ${e.message}; starting with a fresh store`);
    await store.save();
  }
  // Bootstrap admin account from env (idempotent; password never logged).
  if (process.env.VILLAGE_ADMIN_USER && process.env.VILLAGE_ADMIN_PASSWORD) {
    await store.ensureUser(process.env.VILLAGE_ADMIN_USER, process.env.VILLAGE_ADMIN_PASSWORD).catch(() => {});
  }
  // Crash detection (DUR-031): nothing can still be running in a fresh process,
  // so any run left as `running` is interrupted. Mark it honestly instead of
  // leaving clients to wait on a stream that will never resume.
  const interrupted = await recoverInterruptedRuns(store, { staleAfterMs: 0 });
  if (interrupted.length) console.log(`[server] marked ${interrupted.length} orphaned run(s) interrupted`);
  server.listen(PORT, HOST, () => console.log(`Agent Village v3 listening on http://${HOST}:${PORT}`));
  if (runtime) console.log(`[server] Distributed runtime enabled (health port: ${runtime.healthEndpoint?.port ?? 'N/A'})`);

  // Graceful shutdown (#4): stop accepting new runs, abort in-flight runs,
  // flush the store, then close. A hard timeout guarantees exit if drain hangs
  // (e.g. a stuck SSE client or a slow provider that ignores the abort).
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received; draining`);
    const forceExit = setTimeout(() => { console.error('[server] drain timed out; forcing exit'); process.exit(1); }, 10_000);
    forceExit.unref();
    Promise.resolve()
      .then(() => ctx.beginDrain())
      .then(() => new Promise((r) => server.close(r)))
      .then(() => { clearTimeout(forceExit); console.log('[server] drained cleanly'); process.exit(0); })
      .catch((e) => { console.error('[server] drain error:', e); process.exit(1); });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}