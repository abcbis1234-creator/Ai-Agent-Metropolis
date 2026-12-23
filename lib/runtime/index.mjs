/**
 * Metropolis Distributed Runtime - Unified Exports
 * Provides initializeRuntime(), config presets, and Express middleware
 */

export {
  RedisAdapter,
  MockRedisAdapter,
  createRedisAdapter,
} from './redis-adapter.mjs';

export {
  ShardRouter,
  ShardedStore,
  createShardRouter,
  createShardedStore,
} from './shard-router.mjs';

export {
  LeaseManager,
  ResourceCoordinator,
  createLeaseManager,
  createResourceCoordinator,
} from './lease-manager.mjs';

export {
  ClusterManager,
  WorkerProcess,
  createClusterManager,
  createWorkerProcess,
} from './cluster.mjs';

export {
  HealthEndpoint,
  HealthChecks,
  createHealthEndpoint,
} from './health-endpoint.mjs';

export {
  NamespaceManager,
  NamespacedStore,
  createNamespaceManager,
  createNamespacedStore,
} from './namespace.mjs';

export const RuntimeConfig = {
  development: {
    redis: { host: 'localhost', port: 6379 },
    cluster: { minWorkers: 1, maxWorkers: 4, targetUtilization: 0.7 },
    health: { port: 8080, serviceName: 'metropolis-dev' },
    namespace: { defaultQuota: { budgetUsd: 100, maxWorkers: 5, maxRunsPerMinute: 60 } },
  },

  test: {
    redis: null,
    cluster: { minWorkers: 0, maxWorkers: 2, targetUtilization: 0.5 },
    health: { port: 0, serviceName: 'metropolis-test' },
    namespace: { defaultQuota: { budgetUsd: 1000, maxWorkers: 10, maxRunsPerMinute: 1000 } },
  },

  // REDIS_HOST=none selects the in-memory adapter (single-node deploys/tests
  // without Redis infra); an explicit overrides.redis always wins.
  production: (overrides = {}) => ({
    redis: overrides.redis !== undefined
      ? overrides.redis
      : process.env.REDIS_HOST === 'none'
        ? null
        : { host: process.env.REDIS_HOST ?? 'localhost', port: parseInt(process.env.REDIS_PORT ?? '6379', 10) },
    cluster: { minWorkers: parseInt(process.env.VILLAGE_RUNTIME_MIN_WORKERS ?? '4', 10), maxWorkers: 32, targetUtilization: 0.75, ...overrides.cluster },
    health: { port: parseInt(process.env.HEALTH_PORT ?? '8080', 10), serviceName: 'metropolis', ...overrides.health },
    namespace: { defaultQuota: { budgetUsd: 500, maxWorkers: 20, maxRunsPerMinute: 500 }, ...overrides.namespace },
  }),
};

export async function initializeRuntime(config = {}) {
  const {
    redis: redisConfig,
    cluster: clusterConfig = {},
    health: healthConfig = {},
    namespace: namespaceConfig = {},
  } = config;

  let redis = null;
  if (redisConfig) {
    const { createRedisAdapter } = await import('./redis-adapter.mjs');
    redis = createRedisAdapter(redisConfig);
    await redis.connect();
  }

  const { createNamespaceManager } = await import('./namespace.mjs');
  const namespaceManager = createNamespaceManager({
    redis,
    defaultQuota: namespaceConfig.defaultQuota ?? RuntimeConfig.development.namespace.defaultQuota,
  });

  await namespaceManager.createNamespace('default', namespaceConfig.default ?? {});

  const { createHealthEndpoint, HealthChecks } = await import('./health-endpoint.mjs');
  const healthEndpoint = createHealthEndpoint({
    port: healthConfig.port ?? 0,
    serviceName: healthConfig.serviceName ?? 'metropolis',
    version: healthConfig.version ?? '1.0.0',
  });

  if (redis) {
    healthEndpoint.registerCheck('redis', HealthChecks.redis(redis), { critical: true, interval: 10000 });
  }
  healthEndpoint.registerCheck('memory', HealthChecks.memory(1024), { critical: false, interval: 30000 });
  healthEndpoint.registerCheck('eventLoop', HealthChecks.eventLoop(100), { critical: false, interval: 10000 });

  await healthEndpoint.start();

  let clusterManager = null;
  if (clusterConfig.minWorkers !== 0) {
    const { createClusterManager } = await import('./cluster.mjs');
    clusterManager = createClusterManager({ ...clusterConfig, redis });
    await clusterManager.start();
  }

  return {
    redis,
    namespaceManager,
    healthEndpoint,
    clusterManager,
    defaultNamespace: namespaceManager.getNamespace('default'),

    async shutdown() {
      if (clusterManager) await clusterManager.stop();
      await healthEndpoint.stop();
      if (redis) await redis.close();
    },

    getStatus() {
      return {
        redis: !!redis,
        namespaces: namespaceManager.listNamespaces(),
        health: healthEndpoint.getHealth(),
        cluster: clusterManager?.getStatus() ?? null,
      };
    },
  };
}

export function namespaceMiddleware(namespaceManager) {
  return async (req, res, next) => {
    const namespaceId = req.headers['x-namespace-id'] ?? req.headers['x-namespace'] ?? 'default';
    const ns = namespaceManager.getNamespace(namespaceId);
    if (!ns) {
      return res.status(404).json({ error: `Namespace ${namespaceId} not found` });
    }
    req.namespace = namespaceId;
    req.namespaceManager = namespaceManager;
    req.namespacedStore = ns.shardedStore;
    next();
  };
}

import { RedisAdapter, MockRedisAdapter } from './redis-adapter.mjs';
import { ShardRouter, ShardedStore } from './shard-router.mjs';
import { LeaseManager, ResourceCoordinator } from './lease-manager.mjs';
import { ClusterManager, WorkerProcess } from './cluster.mjs';
import { HealthEndpoint, HealthChecks } from './health-endpoint.mjs';
import { NamespaceManager, NamespacedStore } from './namespace.mjs';

export default {
  RedisAdapter,
  MockRedisAdapter,
  ShardRouter,
  ShardedStore,
  LeaseManager,
  ResourceCoordinator,
  ClusterManager,
  WorkerProcess,
  HealthEndpoint,
  HealthChecks,
  NamespaceManager,
  NamespacedStore,
  RuntimeConfig,
  initializeRuntime,
  namespaceMiddleware,
};