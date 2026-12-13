/**
 * Cluster Manager for Metropolis Distributed Runtime
 * Worker pool with sticky routing by runId, graceful scaling, and health checks
 */

import { EventEmitter } from 'node:events';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const WORKER_SCRIPT = resolve('lib/runtime/worker-entry.mjs');

export class ClusterManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.workers = new Map();
    this.runToWorker = new Map();
    this.minWorkers = options.minWorkers ?? 2;
    this.maxWorkers = options.maxWorkers ?? 16;
    this.targetUtilization = options.targetUtilization ?? 0.7;
    this.scaleUpThreshold = options.scaleUpThreshold ?? 0.85;
    this.scaleDownThreshold = options.scaleDownThreshold ?? 0.3;
    this.healthCheckInterval = options.healthCheckInterval ?? 10000;
    this.workerTimeout = options.workerTimeout ?? 30000;
    this.redis = options.redis ?? null;
    this.leaseManager = null;
    this.coordinator = null;
    this.scalingTimer = null;
    this.healthTimer = null;
    this.workerSeq = 0;
    this._shuttingDown = false;
  }

  async start() {
    if (this.redis) {
      await this.redis.connect();
      const { LeaseManager, ResourceCoordinator } = await import('./lease-manager.mjs');
      this.leaseManager = new LeaseManager(this.redis);
      this.coordinator = new ResourceCoordinator(this.leaseManager);
    }

    for (let i = 0; i < this.minWorkers; i++) {
      await this._spawnWorker();
    }

    this.scalingTimer = setInterval(() => this._evaluateScaling(), 30000);
    this.healthTimer = setInterval(() => this._healthCheck(), this.healthCheckInterval);
    this.scalingTimer.unref?.();
    this.healthTimer.unref?.();

    this.emit('started', { workers: this.workers.size });
  }

  async stop() {
    this._shuttingDown = true;
    if (this.scalingTimer) clearInterval(this.scalingTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);

    const drainPromises = [...this.workers.keys()].map(id => this._drainWorker(id));
    await Promise.all(drainPromises);

    for (const [id, worker] of this.workers) {
      worker.process.kill('SIGKILL');
      worker.process.disconnect?.();
    }
    this.workers.clear();
    this.runToWorker.clear();

    if (this.leaseManager) await this.leaseManager.shutdown();
    if (this.redis) await this.redis.close();

    this.emit('stopped');
  }

  async route(runId, payload) {
    let workerId = this.runToWorker.get(runId);

    if (workerId && this.workers.has(workerId)) {
      const worker = this.workers.get(workerId);
      if (worker.status === 'healthy') {
        worker.assignedRuns.add(runId);
        return this._sendToWorker(workerId, { type: 'execute', runId, payload });
      }
    }

    workerId = this._selectWorker();
    if (!workerId) throw new Error('No healthy workers available');

    this.runToWorker.set(runId, workerId);
    const worker = this.workers.get(workerId);
    worker.assignedRuns.add(runId);
    return this._sendToWorker(workerId, { type: 'execute', runId, payload });
  }

  broadcast(message) {
    for (const [id, worker] of this.workers) {
      if (worker.status === 'healthy') {
        worker.process.send(message);
      }
    }
  }

  getStatus() {
    const workers = [];
    let totalAssigned = 0;
    let totalCapacity = 0;

    for (const [id, w] of this.workers) {
      const assigned = w.assignedRuns.size;
      const capacity = w.metrics.maxConcurrent ?? 10;
      workers.push({
        id,
        status: w.status,
        assigned,
        capacity,
        utilization: capacity > 0 ? assigned / capacity : 0,
        uptime: Date.now() - w.startedAt,
        metrics: w.metrics,
      });
      totalAssigned += assigned;
      totalCapacity += capacity;
    }

    return {
      workers,
      totalWorkers: this.workers.size,
      minWorkers: this.minWorkers,
      maxWorkers: this.maxWorkers,
      totalAssigned,
      totalCapacity,
      overallUtilization: totalCapacity > 0 ? totalAssigned / totalCapacity : 0,
      runMappings: this.runToWorker.size,
    };
  }

  async scale(target) {
    target = Math.max(this.minWorkers, Math.min(this.maxWorkers, target));
    const current = this.workers.size;

    if (target > current) {
      for (let i = 0; i < target - current; i++) await this._spawnWorker();
    } else if (target < current) {
      const toRemove = [...this.workers.keys()].slice(0, current - target);
      for (const id of toRemove) await this._drainWorker(id);
    }
    return this.getStatus();
  }

  _selectWorker() {
    let best = null;
    let bestScore = Infinity;

    for (const [id, worker] of this.workers) {
      if (worker.status !== 'healthy') continue;
      const assigned = worker.assignedRuns.size;
      const capacity = worker.metrics.maxConcurrent ?? 10;
      const utilization = capacity > 0 ? assigned / capacity : 0;
      if (utilization < bestScore) {
        bestScore = utilization;
        best = id;
      }
    }
    return best;
  }

  async _spawnWorker() {
    const workerId = `worker-${++this.workerSeq}-${Date.now()}`;
    const workerProcess = fork(WORKER_SCRIPT, {
      env: {
        ...process.env,
        VILLAGE_WORKER_ENTRY: '1',
        WORKER_ID: workerId,
        REDIS_HOST: this.redis?.host,
        REDIS_PORT: String(this.redis?.port ?? 6379),
      },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    workerProcess.unref?.();

    const worker = {
      id: workerId,
      process: workerProcess,
      status: 'starting',
      startedAt: Date.now(),
      assignedRuns: new Set(),
      metrics: { maxConcurrent: 10, processed: 0, errors: 0, avgLatency: 0 },
      lastHeartbeat: Date.now(),
    };

    this.workers.set(workerId, worker);

    workerProcess.on('message', (msg) => this._handleWorkerMessage(workerId, msg));
    workerProcess.on('exit', (code, signal) => this._handleWorkerExit(workerId, code, signal));
    workerProcess.on('error', (err) => this._handleWorkerError(workerId, err));

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Worker startup timeout')), 10000);
      workerProcess.once('message', (msg) => {
        if (msg.type === 'ready') {
          clearTimeout(timeout);
          worker.status = 'healthy';
          worker.metrics = msg.metrics ?? worker.metrics;
          resolve();
        }
      });
    });

    this.emit('worker_started', { workerId });
    return workerId;
  }

  async _drainWorker(workerId) {
    const worker = this.workers.get(workerId);
    if (!worker) return;

    worker.status = 'draining';
    this.emit('worker_draining', { workerId });

    const start = Date.now();
    while (worker.assignedRuns.size > 0 && Date.now() - start < this.workerTimeout) {
      await new Promise(r => setTimeout(r, 500));
    }

    for (const runId of worker.assignedRuns) {
      this.runToWorker.delete(runId);
      try {
        await this.route(runId, { reassigned: true });
      } catch {
        this.emit('run_orphaned', { runId, workerId });
      }
    }

    worker.process.send({ type: 'shutdown' });
    worker.process.kill('SIGTERM');
    await new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(), 5000);
      worker.process.once('exit', () => { clearTimeout(timeout); resolve(); });
    });

    this.workers.delete(workerId);
    this.emit('worker_stopped', { workerId });
  }

  _handleWorkerMessage(workerId, msg) {
    const worker = this.workers.get(workerId);
    if (!worker) return;

    switch (msg.type) {
      case 'heartbeat':
        worker.lastHeartbeat = Date.now();
        worker.metrics = { ...worker.metrics, ...msg.metrics };
        if (worker.status !== 'healthy') worker.status = 'healthy';
        break;

      case 'completed':
        worker.assignedRuns.delete(msg.runId);
        this.runToWorker.delete(msg.runId);
        worker.metrics.processed = (worker.metrics.processed ?? 0) + 1;
        this.emit('run_completed', { runId: msg.runId, workerId, result: msg.result });
        break;

      case 'error':
        worker.assignedRuns.delete(msg.runId);
        this.runToWorker.delete(msg.runId);
        worker.metrics.errors = (worker.metrics.errors ?? 0) + 1;
        this.emit('run_error', { runId: msg.runId, workerId, error: msg.error });
        break;

      case 'metrics':
        worker.metrics = { ...worker.metrics, ...msg.metrics };
        break;
    }
  }

  _handleWorkerExit(workerId, code, signal) {
    const worker = this.workers.get(workerId);
    if (worker) {
      for (const runId of worker.assignedRuns) {
        this.runToWorker.delete(runId);
        this.emit('run_orphaned', { runId, workerId, exitCode: code, signal });
      }
      this.workers.delete(workerId);
    }
    this.emit('worker_exited', { workerId, code, signal });

    if (this.workers.size < this.minWorkers && !this._shuttingDown) {
      setTimeout(() => this._spawnWorker(), 1000);
    }
  }

  _handleWorkerError(workerId, err) {
    this.emit('worker_error', { workerId, error: err.message });
  }

  async _sendToWorker(workerId, message) {
    const worker = this.workers.get(workerId);
    if (!worker || worker.status !== 'healthy') throw new Error('Worker not available');

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Worker request timeout')), 60000);
      const handler = (msg) => {
        if (msg.runId === message.runId) {
          clearTimeout(timeout);
          worker.process.off('message', handler);
          if (msg.type === 'result') resolve(msg.result);
          else reject(new Error(msg.error ?? 'Unknown error'));
        }
      };
      worker.process.on('message', handler);
      worker.process.send(message);
    });
  }

  _evaluateScaling() {
    const status = this.getStatus();
    const util = status.overallUtilization;

    if (util > this.scaleUpThreshold && status.totalWorkers < this.maxWorkers) {
      this._spawnWorker().catch(err => this.emit('scale_error', { action: 'up', error: err.message }));
    } else if (util < this.scaleDownThreshold && status.totalWorkers > this.minWorkers) {
      const workers = [...this.workers.entries()].filter(([, w]) => w.status === 'healthy');
      if (workers.length > this.minWorkers) {
        workers.sort((a, b) => (a[1].assignedRuns.size / (a[1].metrics.maxConcurrent ?? 10)) - (b[1].assignedRuns.size / (b[1].metrics.maxConcurrent ?? 10)));
        this._drainWorker(workers[0][0]).catch(err => this.emit('scale_error', { action: 'down', error: err.message }));
      }
    }
  }

  _healthCheck() {
    const now = Date.now();
    for (const [id, worker] of this.workers) {
      if (now - worker.lastHeartbeat > this.healthCheckInterval * 3) {
        worker.status = 'unhealthy';
        this.emit('worker_unhealthy', { workerId: id, lastHeartbeat: worker.lastHeartbeat });
        this._drainWorker(id).catch(() => {});
      }
    }
  }
}

export class WorkerProcess extends EventEmitter {
  constructor(options = {}) {
    super();
    this.id = process.env.WORKER_ID ?? `worker-${Date.now()}`;
    this.maxConcurrent = options.maxConcurrent ?? 10;
    this.handlers = new Map();
    this.active = new Set();
    this.metrics = { processed: 0, errors: 0, avgLatency: 0, maxConcurrent: this.maxConcurrent };

    process.on('message', (msg) => this._handleMessage(msg));
    process.on('SIGTERM', () => this.shutdown());
    process.on('SIGINT', () => this.shutdown());
  }

  registerHandler(type, handler) {
    this.handlers.set(type, handler);
  }

  async _handleMessage(msg) {
    if (msg.type === 'execute') {
      await this._execute(msg.runId, msg.payload);
    } else if (msg.type === 'shutdown') {
      this.shutdown();
    }
  }

  async _execute(runId, payload) {
    if (this.active.size >= this.maxConcurrent) {
      this._send({ type: 'error', runId, error: 'Worker at capacity' });
      return;
    }

    this.active.add(runId);
    const start = Date.now();

    try {
      const handler = this.handlers.get('execute') ?? this._defaultHandler;
      const result = await handler(payload, { runId, signal: AbortSignal.none });
      this.metrics.processed++;
      this.metrics.avgLatency = (this.metrics.avgLatency * (this.metrics.processed - 1) + (Date.now() - start)) / this.metrics.processed;
      this._send({ type: 'result', runId, result });
    } catch (err) {
      this.metrics.errors++;
      this._send({ type: 'error', runId, error: err.message });
    } finally {
      this.active.delete(runId);
      this._sendHeartbeat();
    }
  }

  async _defaultHandler(payload) {
    return { ok: true, echo: payload };
  }

  _send(msg) {
    process.send?.(msg);
  }

  _sendHeartbeat() {
    this._send({
      type: 'heartbeat',
      metrics: {
        active: this.active.size,
        processed: this.metrics.processed,
        errors: this.metrics.errors,
        avgLatency: this.metrics.avgLatency,
        maxConcurrent: this.maxConcurrent,
      },
    });
  }

  ready() {
    process.send?.({ type: 'ready', metrics: this.metrics });
  }

  shutdown() {
    this._send({ type: 'shutdown_ack' });
    setTimeout(() => process.exit(0), 500);
  }
}

export function createClusterManager(options) {
  return new ClusterManager(options);
}

export function createWorkerProcess(options) {
  return new WorkerProcess(options);
}