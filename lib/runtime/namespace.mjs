/**
 * Namespace Manager for Metropolis Distributed Runtime
 * Hard multi-tenancy isolation with separate stores, budgets, and Metropolis instances per namespace
 */

import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { ShardedStore, createShardedStore, ShardRouter, createShardRouter } from './shard-router.mjs';
import { MockRedisAdapter } from './redis-adapter.mjs';

export class NamespaceManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.redis = options.redis;
    this.namespaces = new Map();
    this.globalQuota = options.globalQuota ?? { budgetUsd: 1000, maxWorkers: 50, maxRunsPerMinute: 1000 };
    this.defaultQuota = options.defaultQuota ?? { budgetUsd: 50, maxWorkers: 5, maxRunsPerMinute: 60 };
    this.rateLimitWindows = new Map();
    this.budgetTracker = new Map();
    this.namespacedStores = new Map();
  }

  async createNamespace(id, config = {}) {
    if (this.namespaces.has(id)) throw new Error(`Namespace ${id} already exists`);

    const quota = { ...this.defaultQuota, ...config.quota };
    const redisAdapter = this.redis ?? new MockRedisAdapter();
    if (!this.redis) await redisAdapter.connect();

    const shards = [{ id: `${id}-shard1`, adapter: redisAdapter }];
    const router = new ShardRouter(shards);
    redisAdapter.id = `${id}-shard1`;
    const shardedStore = new ShardedStore(router, [redisAdapter]);

    const budget = {
      budgetUsd: quota.budgetUsd,
      spentUsd: 0,
      lastReset: Date.now(),
    };

    const namespace = {
      id,
      quota,
      budget,
      config: { ...config, createdAt: Date.now() },
      shardedStore,
      rateLimitCount: 0,
      rateLimitWindow: Date.now(),
      metropolisInstance: null,
      activeRuns: new Set(),
      suspended: false,
    };

    this.namespaces.set(id, namespace);
    this.budgetTracker.set(id, budget);

    this.emit('namespace_created', { namespaceId: id, quota });
    return namespace;
  }

  getNamespace(id) {
    return this.namespaces.get(id) ?? null;
  }

  listNamespaces() {
    return [...this.namespaces.values()].map(ns => ({
      id: ns.id,
      quota: ns.quota,
      budget: { ...ns.budget, remaining: ns.budget.budgetUsd - ns.budget.spentUsd },
      activeRuns: ns.activeRuns.size,
      suspended: ns.suspended,
    }));
  }

  async deleteNamespace(id) {
    const ns = this.namespaces.get(id);
    if (!ns) return { deleted: false, reason: 'not_found' };

    if (ns.activeRuns.size > 0) {
      return { deleted: false, reason: 'active_runs', activeRuns: ns.activeRuns.size };
    }

    ns.suspended = true;
    this.namespaces.delete(id);
    this.budgetTracker.delete(id);
    this.rateLimitWindows.delete(id);

    this.emit('namespace_deleted', { namespaceId: id });
    return { deleted: true, namespaceId: id };
  }

  async execute(namespaceId, executionConfig) {
    const ns = this.namespaces.get(namespaceId);
    if (!ns) throw new Error(`Namespace ${namespaceId} not found`);
    if (ns.suspended) throw new Error(`Namespace ${namespaceId} is suspended`);

    this._checkRateLimit(ns);
    this._checkBudget(ns);

    ns.activeRuns.add(executionConfig.runId ?? `run-${Date.now()}`);
    this.emit('execution_started', { namespaceId, runId: executionConfig.runId });

    try {
      const result = await this._runExecution(ns, executionConfig);
      ns.activeRuns.delete(executionConfig.runId ?? 'unknown');
      this.emit('execution_completed', { namespaceId, runId: executionConfig.runId, success: true });
      return { ...result, namespace: namespaceId };
    } catch (err) {
      ns.activeRuns.delete(executionConfig.runId ?? 'unknown');
      this.emit('execution_completed', { namespaceId, runId: executionConfig.runId, success: false, error: err.message });
      throw err;
    }
  }

  _checkRateLimit(ns) {
    const now = Date.now();
    if (now - ns.rateLimitWindow > 60000) {
      ns.rateLimitCount = 0;
      ns.rateLimitWindow = now;
    }
    ns.rateLimitCount++;
    if (ns.rateLimitCount > ns.quota.maxRunsPerMinute) {
      throw new Error(`Rate limited: ${ns.rateLimitCount}/${ns.quota.maxRunsPerMinute} runs per minute`);
    }
  }

  _checkBudget(ns) {
    const budget = this.budgetTracker.get(ns.id);
    if (budget.spentUsd >= budget.budgetUsd) {
      throw new Error(`Budget exceeded: $${budget.spentUsd}/$${budget.budgetUsd}`);
    }
  }

  async _runExecution(ns, config) {
    const estimatedCost = config.estimatedCost ?? 0.01;
    const budget = this.budgetTracker.get(ns.id);
    budget.spentUsd += estimatedCost;

    return {
      runId: config.runId ?? `run-${Date.now()}`,
      fixtureClass: config.fixtureClass,
      output: { status: 'completed', cost: estimatedCost },
      budgetRemaining: budget.budgetUsd - budget.spentUsd,
    };
  }

  suspendNamespace(id) {
    const ns = this.namespaces.get(id);
    if (!ns) throw new Error(`Namespace ${id} not found`);
    ns.suspended = true;
    this.emit('namespace_suspended', { namespaceId: id });
  }

  resumeNamespace(id) {
    const ns = this.namespaces.get(id);
    if (!ns) throw new Error(`Namespace ${id} not found`);
    ns.suspended = false;
    this.emit('namespace_resumed', { namespaceId: id });
  }

  getBudget(namespaceId) {
    const budget = this.budgetTracker.get(namespaceId);
    return budget ? { ...budget, remaining: budget.budgetUsd - budget.spentUsd } : null;
  }

  chargeBudget(namespaceId, amountUsd) {
    const budget = this.budgetTracker.get(namespaceId);
    if (!budget) throw new Error(`Namespace ${namespaceId} not found`);
    budget.spentUsd += amountUsd;
    return { spent: budget.spentUsd, remaining: budget.budgetUsd - budget.spentUsd };
  }

  resetBudget(namespaceId) {
    const budget = this.budgetTracker.get(namespaceId);
    if (!budget) throw new Error(`Namespace ${namespaceId} not found`);
    budget.spentUsd = 0;
    budget.lastReset = Date.now();
    return budget;
  }

  attachMetropolisInstance(namespaceId, instance) {
    const ns = this.namespaces.get(namespaceId);
    if (!ns) throw new Error(`Namespace ${namespaceId} not found`);
    ns.metropolisInstance = instance;
  }

  getMetropolisInstance(namespaceId) {
    const ns = this.namespaces.get(namespaceId);
    return ns?.metropolisInstance ?? null;
  }

  getStore(namespaceId) {
    if (this.namespacedStores.has(namespaceId)) {
      return this.namespacedStores.get(namespaceId);
    }
    const ns = this.namespaces.get(namespaceId);
    if (!ns) return null;
    const store = new NamespacedStore(this, namespaceId);
    this.namespacedStores.set(namespaceId, store);
    return store;
  }
}

export class NamespacedStore {
  constructor(namespaceManager, namespaceId) {
    this.namespaceManager = namespaceManager;
    this.namespaceId = namespaceId;
  }

  _getStore() {
    const ns = this.namespaceManager.namespaces.get(this.namespaceId);
    if (!ns) throw new Error(`No store for namespace ${this.namespaceId}`);
    return ns.shardedStore;
  }

  async set(key, value, ttlMs = null) {
    const prefixed = `${this.namespaceId}:${key}`;
    return this._getStore().set(prefixed, value, ttlMs);
  }

  async get(key) {
    const prefixed = `${this.namespaceId}:${key}`;
    return this._getStore().get(prefixed);
  }

  async del(key) {
    const prefixed = `${this.namespaceId}:${key}`;
    return this._getStore().del(prefixed);
  }

  async mget(keys) {
    const prefixed = keys.map(k => `${this.namespaceId}:${k}`);
    return this._getStore().mget(prefixed);
  }

  async mset(entries, ttlMs = null) {
    const prefixed = entries.map(([k, v]) => [`${this.namespaceId}:${k}`, v]);
    return this._getStore().mset(prefixed, ttlMs);
  }
}

export function createNamespaceManager(options) {
  return new NamespaceManager(options);
}

export function createNamespacedStore(namespaceManager, namespaceId) {
  return new NamespacedStore(namespaceManager, namespaceId);
}