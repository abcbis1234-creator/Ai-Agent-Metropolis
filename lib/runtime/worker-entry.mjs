/**
 * Worker Entry Point for Metropolis Distributed Runtime
 * Forked worker process with IPC handlers for executing pipeline runs.
 *
 * Auto-starts only when VILLAGE_WORKER_ENTRY=1 (ClusterManager forks it that
 * way; see lib/runtime/cluster.mjs). Importing this module in tests is safe:
 * it registers nothing and opens no handles until startWorker() is called.
 */

import { WorkerProcess } from './cluster.mjs';
import { buildOrg } from '../dept/org.mjs';
import { King } from '../dept/king.mjs';
import { Metropolis } from '../dept/orchestrator.mjs';
import { makePipelineAdapter } from '../dept/adapter.mjs';
import { Store } from '../store.mjs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Mirror of server.mjs ORG_CONFIG (kept local: importing server.mjs from a
// forked worker would boot the HTTP layer). Keep in sync with server.mjs.
export const WORKER_ORG = [
  { id: 'math', toolSet: ['calculator'], heads: [{ id: 'arith-head', toolSet: ['calculator'], workerTypes: ['arithmetic', 'multi-step-math'], maxConcurrentWorkers: 10 }] },
  { id: 'memory', toolSet: ['remember', 'recall'], heads: [{ id: 'memory-head', toolSet: ['remember', 'recall'], workerTypes: ['memory-remember', 'memory-recall'], maxConcurrentWorkers: 10 }] },
  { id: 'retrieval', toolSet: ['recall', 'external_http'], heads: [{ id: 'retrieval-head', toolSet: ['recall', 'external_http'], workerTypes: ['research', 'multi-hop'], maxConcurrentWorkers: 10 }] },
  { id: 'planning', toolSet: ['calculator', 'clock', 'recall'], heads: [{ id: 'planning-head', toolSet: ['calculator', 'clock', 'recall'], workerTypes: ['multi-step-plan', 'synthesis'], maxConcurrentWorkers: 10 }] },
  { id: 'critique', toolSet: [], heads: [{ id: 'critique-head', toolSet: [], workerTypes: ['critique', 'review'], maxConcurrentWorkers: 10 }] },
];

export function buildWorkerMetropolis({ store, provider, budgetMaxUsd } = {}) {
  const org = buildOrg({ departments: WORKER_ORG });
  const king = new King({ budgetMaxUsd: budgetMaxUsd ?? Number(process.env.VILLAGE_BUDGET_USD ?? 5) });
  const runPipeline = makePipelineAdapter({ provider, store, user: 'worker' });
  return new Metropolis({ org, king, runPipeline });
}

/** IPC 'execute' handler: payload {runId, input{message,...}, fixtureClass, config}. */
export function createExecuteHandler({ metropolis, metropolisFactory } = {}) {
  let cached = metropolis ?? null;
  let pending = null;
  const getMetropolis = async (config) => {
    if (cached) return cached;
    if (!pending) pending = (metropolisFactory ?? (async () => {
      const here = fileURLToPath(new URL('../../', import.meta.url));
      const store = new Store(process.env.VILLAGE_STATE_PATH
        ? resolve(process.env.VILLAGE_STATE_PATH)
        : join(here, 'data', 'state.sqlite'));
      await store.load();
      return buildWorkerMetropolis({ store, provider: config?.provider });
    }))();
    cached = await pending;
    return cached;
  };

  return async (payload = {}, context = {}) => {
    const { runId, input = {}, fixtureClass, config } = payload;
    try {
      const metro = await getMetropolis(config);
      const task = {
        ...input,
        fixtureClass: fixtureClass ?? input.fixtureClass ?? 'arithmetic',
        message: input.message ?? input.text ?? JSON.stringify(input),
        runId: runId ?? input.runId ?? null,
      };
      const result = await metro.dispatch(task, { signal: context.signal });
      return { success: result?.ok !== false, result, runId };
    } catch (err) {
      return { success: false, error: err.message, runId };
    }
  };
}

export function startWorker() {
  const worker = new WorkerProcess({
    maxConcurrent: parseInt(process.env.WORKER_MAX_CONCURRENT ?? '10', 10),
  });
  worker.registerHandler('execute', createExecuteHandler());
  worker.registerHandler('health', async () => {
    const mem = process.memoryUsage();
    return {
      healthy: true,
      pid: process.pid,
      uptime: process.uptime(),
      memory: {
        rss: Math.round(mem.rss / 1024 / 1024),
        heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      },
    };
  });
  worker.ready();
  const heartbeat = setInterval(() => worker._sendHeartbeat(), 5000);
  heartbeat.unref?.(); // fork IPC channel keeps the worker alive, not this timer
  console.log(`Worker ${worker.id} ready`);
  return worker;
}

if (process.env.VILLAGE_WORKER_ENTRY === '1') {
  startWorker();
}

export default startWorker;
