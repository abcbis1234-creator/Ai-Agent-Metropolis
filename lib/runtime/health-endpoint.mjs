/**
 * Health Endpoint for Metropolis Distributed Runtime
 * Provides /healthz, /readyz, /livez, and /metrics (Prometheus format)
 */

import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';

export class HealthEndpoint extends EventEmitter {
  constructor(options = {}) {
    super();
    this.port = options.port ?? 8080;
    this.serviceName = options.serviceName ?? 'metropolis';
    this.version = options.version ?? '1.0.0';
    this.checks = new Map();
    this.results = new Map();
    this.server = null;
    this.startTime = Date.now();
    this.requestCount = 0;
    this.errorCount = 0;
    this.latencies = [];
  }

  registerCheck(name, checkFn, options = {}) {
    this.checks.set(name, { fn: checkFn, critical: options.critical ?? false, interval: options.interval ?? 30000, timeout: options.timeout ?? 5000 });
  }

  async runAllChecks() {
    const promises = [];
    for (const [name, check] of this.checks) {
      promises.push(this._runCheck(name, check));
    }
    await Promise.allSettled(promises);
  }

  async _runCheck(name, check) {
    const start = performance.now();
    try {
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), check.timeout));
      const result = await Promise.race([check.fn(), timeoutPromise]);
      const latency = performance.now() - start;
      this.results.set(name, { status: 'pass', latencyMs: latency, timestamp: Date.now(), output: result });
    } catch (err) {
      const latency = performance.now() - start;
      this.results.set(name, { status: 'fail', latencyMs: latency, timestamp: Date.now(), error: err.message });
    }
  }

  getHealth() {
    let overall = 'pass';
    const components = {};
    for (const [name, result] of this.results) {
      components[name] = { status: result.status, latency: result.latencyMs };
      if (result.status === 'fail' && this.checks.get(name)?.critical) overall = 'fail';
      else if (result.status === 'fail') overall = 'degraded';
    }
    return {
      status: overall,
      service: this.serviceName,
      version: this.version,
      uptime: Date.now() - this.startTime,
      timestamp: new Date().toISOString(),
      components,
    };
  }

  getReadiness() {
    const health = this.getHealth();
    const criticalChecks = [...this.checks.entries()].filter(([, c]) => c.critical);
    const ready = criticalChecks.every(([name]) => this.results.get(name)?.status === 'pass');
    return { ready, service: this.serviceName, timestamp: new Date().toISOString() };
  }

  getLiveness() {
    return { alive: true, service: this.serviceName, uptime: Date.now() - this.startTime, timestamp: new Date().toISOString() };
  }

  getMetrics() {
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const avgLatency = this.latencies.length ? this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length : 0;

    const lines = [
      `# HELP metropolis_uptime_seconds Process uptime in seconds`,
      `# TYPE metropolis_uptime_seconds gauge`,
      `metropolis_uptime_seconds ${((Date.now() - this.startTime) / 1000).toFixed(3)}`,
      `# HELP metropolis_requests_total Total HTTP requests`,
      `# TYPE metropolis_requests_total counter`,
      `metropolis_requests_total ${this.requestCount}`,
      `# HELP metropolis_errors_total Total errors`,
      `# TYPE metropolis_errors_total counter`,
      `metropolis_errors_total ${this.errorCount}`,
      `# HELP metropolis_latency_ms Average request latency`,
      `# TYPE metropolis_latency_ms gauge`,
      `metropolis_latency_ms ${avgLatency.toFixed(2)}`,
      `# HELP metropolis_memory_bytes Memory usage`,
      `# TYPE metropolis_memory_bytes gauge`,
      `metropolis_memory_bytes{type="rss"} ${mem.rss}`,
      `metropolis_memory_bytes{type="heapUsed"} ${mem.heapUsed}`,
      `metropolis_memory_bytes{type="heapTotal"} ${mem.heapTotal}`,
      `metropolis_memory_bytes{type="external"} ${mem.external}`,
      `# HELP metropolis_cpu_seconds CPU usage`,
      `# TYPE metropolis_cpu_seconds counter`,
      `metropolis_cpu_seconds{type="user"} ${(cpu.user / 1e6).toFixed(3)}`,
      `metropolis_cpu_seconds{type="system"} ${(cpu.system / 1e6).toFixed(3)}`,
      `# HELP metropolis_check_status Health check status (1=pass, 0=fail)`,
      `# TYPE metropolis_check_status gauge`,
    ];

    for (const [name, result] of this.results) {
      lines.push(`metropolis_check_status{check="${name}"} ${result.status === 'pass' ? 1 : 0}`);
    }

    return lines.join('\n') + '\n';
  }

  async start() {
    this.server = createServer(async (req, res) => {
      const start = performance.now();
      this.requestCount++;

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-cache');

      try {
        let body;
        let statusCode = 200;

        switch (req.url) {
          case '/healthz':
            await this.runAllChecks();
            body = this.getHealth();
            statusCode = body.status === 'fail' ? 503 : 200;
            break;
          case '/readyz':
            await this.runAllChecks();
            body = this.getReadiness();
            statusCode = body.ready ? 200 : 503;
            break;
          case '/livez':
            body = this.getLiveness();
            break;
          case '/metrics':
            res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
            body = this.getMetrics();
            break;
          default:
            statusCode = 404;
            body = { error: 'Not found' };
        }

        res.writeHead(statusCode);
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      } catch (err) {
        this.errorCount++;
        res.writeHead(500);
        res.end(JSON.stringify({ error: err.message }));
      } finally {
        this.latencies.push(performance.now() - start);
        if (this.latencies.length > 1000) this.latencies.shift();
      }
    });

    return new Promise((resolve, reject) => {
      this.server.listen(this.port, (err) => {
        if (err) reject(err);
        else {
          console.log(`Health endpoint listening on port ${this.port}`);
          this._startPeriodicChecks();
          resolve();
        }
      });
    });
  }

  _startPeriodicChecks() {
    this._periodicTimers = [];
    for (const [name, check] of this.checks) {
      if (check.interval > 0) {
        const t = setInterval(() => this._runCheck(name, check), check.interval);
        t.unref?.();
        this._periodicTimers.push(t);
      }
    }
  }

  async stop() {
    if (this._periodicTimers) {
      for (const t of this._periodicTimers) clearInterval(t);
      this._periodicTimers = [];
    }
    if (this.server) {
      await new Promise(resolve => this.server.close(resolve));
      this.server = null;
    }
  }
}

export const HealthChecks = {
  redis: (redis) => async () => {
    const start = performance.now();
    await redis.ping();
    return { latencyMs: performance.now() - start };
  },

  memory: (maxHeapMb = 1024) => async () => {
    const mem = process.memoryUsage();
    const heapUsedMb = mem.heapUsed / 1024 / 1024;
    if (heapUsedMb > maxHeapMb) throw new Error(`Heap ${heapUsedMb.toFixed(1)}MB exceeds limit ${maxHeapMb}MB`);
    return { heapUsedMb: heapUsedMb.toFixed(1), rssMb: (mem.rss / 1024 / 1024).toFixed(1) };
  },

  eventLoop: (maxLagMs = 100) => async () => {
    const start = performance.now();
    await new Promise(r => setImmediate(r));
    const lag = performance.now() - start;
    if (lag > maxLagMs) throw new Error(`Event loop lag ${lag.toFixed(1)}ms exceeds ${maxLagMs}ms`);
    return { lagMs: lag.toFixed(1) };
  },

  disk: (path = '.', minFreeMb = 100) => async () => {
    const { statfs } = await import('node:fs/promises');
    const stats = await statfs(path);
    const freeMb = (stats.bfree * stats.bsize) / 1024 / 1024;
    if (freeMb < minFreeMb) throw new Error(`Disk free ${freeMb.toFixed(1)}MB below ${minFreeMb}MB`);
    return { freeMb: freeMb.toFixed(1) };
  },

  custom: (name, fn) => async () => fn(),
};

export function createHealthEndpoint(options) {
  return new HealthEndpoint(options);
}