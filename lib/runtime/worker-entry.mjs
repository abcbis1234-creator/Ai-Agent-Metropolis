/**
 * Worker Entry Point for Metropolis Distributed Runtime
 * Forked worker process with IPC handlers for executing pipeline runs
 */

import { WorkerProcess } from './cluster.mjs';

const worker = new WorkerProcess({
  maxConcurrent: parseInt(process.env.WORKER_MAX_CONCURRENT ?? '10', 10),
});

worker.registerHandler('execute', async (payload, context) => {
  const { runId, input, fixtureClass, config } = payload;

  try {
    const { default: Metropolis } = await import('../metropolis.mjs');
    const metropolis = new Metropolis(config ?? {});
    const result = await metropolis.run(fixtureClass ?? 'default', input, { runId, ...context });
    return { success: true, result, runId };
  } catch (err) {
    return { success: false, error: err.message, stack: err.stack, runId };
  }
});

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

setInterval(() => worker._sendHeartbeat(), 5000);

console.log(`Worker ${worker.id} ready`);

export { worker };