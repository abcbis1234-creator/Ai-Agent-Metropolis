import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RedisAdapter,
  MockRedisAdapter,
  createRedisAdapter,
} from '../lib/runtime/redis-adapter.mjs';
import {
  ShardRouter,
  ShardedStore,
  createShardRouter,
  createShardedStore,
} from '../lib/runtime/shard-router.mjs';
import {
  LeaseManager,
  ResourceCoordinator,
  createLeaseManager,
  createResourceCoordinator,
} from '../lib/runtime/lease-manager.mjs';
import {
  ClusterManager,
  WorkerProcess,
  createClusterManager,
  createWorkerProcess,
} from '../lib/runtime/cluster.mjs';
import {
  HealthEndpoint,
  HealthChecks,
  createHealthEndpoint,
} from '../lib/runtime/health-endpoint.mjs';
import {
  NamespaceManager,
  NamespacedStore,
  createNamespaceManager,
  createNamespacedStore,
} from '../lib/runtime/namespace.mjs';
import { initializeRuntime, RuntimeConfig, namespaceMiddleware } from '../lib/runtime/index.mjs';

// ============ Redis Adapter Tests ============

test('MockRedisAdapter basic operations', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  await redis.set('key1', 'value1');
  assert.equal(await redis.get('key1'), 'value1');

  await redis.set('key2', 'value2', 100);
  assert.equal(await redis.get('key2'), 'value2');

  await redis.del('key1');
  assert.equal(await redis.get('key1'), null);

  await redis.close();
});

test('MockRedisAdapter hash operations', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  await redis.hset('user:1', 'name', 'Alice');
  await redis.hset('user:1', 'age', '30');
  assert.equal(await redis.hget('user:1', 'name'), 'Alice');
  assert.equal(await redis.hget('user:1', 'age'), '30');

  const all = await redis.hgetall('user:1');
  assert.equal(all.name, 'Alice');
  assert.equal(all.age, '30');

  await redis.close();
});

test('MockRedisAdapter sorted set operations', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  await redis.zadd('leaderboard', 100, 'alice');
  await redis.zadd('leaderboard', 200, 'bob');
  await redis.zadd('leaderboard', 50, 'charlie');

  const top = await redis.zrevrange('leaderboard', 0, 1, true);
  assert.equal(top[0], 'bob');
  assert.equal(top[1], '200');

  const rank = await redis.zrank('leaderboard', 'alice');
  assert.equal(rank, 1);

  await redis.close();
});

test('MockRedisAdapter pub/sub', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const received = [];
  await redis.subscribe('channel1', (msg) => received.push(msg));

  await redis.publish('channel1', 'hello');
  await redis.publish('channel1', 'world');

  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(received, ['hello', 'world']);

  await redis.close();
});

test('MockRedisAdapter distributed locks', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const lock1 = await redis.lock('resource1', 5000, 'owner1');
  assert.ok(lock1);

  const lock2 = await redis.lock('resource1', 5000, 'owner2');
  assert.equal(lock2, null);

  const released = await redis.unlock('resource1', lock1);
  assert.equal(released, 1);

  const lock3 = await redis.lock('resource1', 5000, 'owner3');
  assert.ok(lock3);

  await redis.close();
});

test('MockRedisAdapter rate limiting', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  for (let i = 0; i < 5; i++) {
    const rl = await redis.rateLimit('api:test', 5, 60000);
    assert.equal(rl.allowed, true);
    assert.equal(rl.remaining, 4 - i);
  }

  const rl = await redis.rateLimit('api:test', 5, 60000);
  assert.equal(rl.allowed, false);
  assert.equal(rl.remaining, 0);

  await redis.close();
});

// ============ Shard Router Tests ============

test('ShardRouter consistent hashing', () => {
  const shards = [
    { id: 'shard1', host: 'localhost', port: 6380 },
    { id: 'shard2', host: 'localhost', port: 6381 },
    { id: 'shard3', host: 'localhost', port: 6382 },
  ];

  const router = new ShardRouter(shards);

  const key = 'user:12345';
  const shard1 = router.getShard(key);
  const shard2 = router.getShard(key);
  assert.equal(shard1.id, shard2.id);

  const distribution = new Set();
  for (let i = 0; i < 1000; i++) {
    distribution.add(router.getShard(`key:${i}`).id);
  }
  assert.equal(distribution.size, 3);
});

test('ShardRouter replicas', () => {
  const shards = [
    { id: 'shard1' }, { id: 'shard2' }, { id: 'shard3' },
  ];
  const router = new ShardRouter(shards);

  const replicas = router.getReplicas('key:1', 2);
  assert.equal(replicas.length, 2);
  assert.notEqual(replicas[0].id, replicas[1].id);
});

test('ShardRouter dynamic add/remove', () => {
  const router = new ShardRouter([{ id: 'shard1' }, { id: 'shard2' }]);
  assert.equal(router.size, 2);

  router.addShard({ id: 'shard3' });
  assert.equal(router.size, 3);

  router.removeShard('shard1');
  assert.equal(router.size, 2);
});

test('ShardedStore basic operations', async () => {
  const redis1 = new MockRedisAdapter();
  const redis2 = new MockRedisAdapter();
  redis1.id = 's1';
  redis2.id = 's2';
  await redis1.connect(); await redis2.connect();

  const router = new ShardRouter([{ id: 's1', adapter: redis1 }, { id: 's2', adapter: redis2 }]);
  const store = new ShardedStore(router, [redis1, redis2]);

  await store.set('key1', 'value1');
  assert.equal(await store.get('key1'), 'value1');

  await store.set('key2', 'value2');
  assert.equal(await store.get('key2'), 'value2');

  await redis1.close(); await redis2.close();
});

test('ShardedStore replication', async () => {
  const redis1 = new MockRedisAdapter();
  const redis2 = new MockRedisAdapter();
  const redis3 = new MockRedisAdapter();
  redis1.id = 's1';
  redis2.id = 's2';
  redis3.id = 's3';
  await redis1.connect(); await redis2.connect(); await redis3.connect();

  const router = new ShardRouter([
    { id: 's1', adapter: redis1 },
    { id: 's2', adapter: redis2 },
    { id: 's3', adapter: redis3 },
  ]);
  const store = new ShardedStore(router, [redis1, redis2, redis3]);

  await store.setReplicated('replicated-key', 'replicated-value', null, 2);
  const val = await store.getReplicated('replicated-key', 2);
  assert.equal(val, 'replicated-value');

  await redis1.close(); await redis2.close(); await redis3.close();
});

// ============ Lease Manager Tests ============

test('LeaseManager acquire/release', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const leaseManager = new LeaseManager(redis, { defaultTtl: 5000 });

  const result = await leaseManager.acquire('resource1', 'owner1');
  assert.equal(result.acquired, true);
  assert.ok(result.leaseId);

  const status = await leaseManager.status(result.leaseId);
  assert.equal(status.active, true);
  assert.equal(status.owner, 'owner1');

  const released = await leaseManager.release(result.leaseId);
  assert.equal(released.released, true);

  const status2 = await leaseManager.status(result.leaseId);
  assert.equal(status2.active, false);

  await redis.close();
});

test('LeaseManager renewal', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const leaseManager = new LeaseManager(redis, { defaultTtl: 5000 });

  const result = await leaseManager.acquire('resource1', 'owner1', 1000);
  const initialExpiry = result.expiry;

  await new Promise(r => setTimeout(r, 50));
  const renewed = await leaseManager.renew(result.leaseId, 2000);
  assert.equal(renewed.renewed, true);
  assert.ok(renewed.expiry > initialExpiry);

  await leaseManager.shutdown();
  await redis.close();
});

test('LeaseManager revoke', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const leaseManager = new LeaseManager(redis);

  await leaseManager.acquire('resource1', 'owner1');
  const revoked = await leaseManager.revoke('resource1', 'owner1');
  assert.equal(revoked.revoked, true);

  await redis.close();
});

test('ResourceCoordinator request/release', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const leaseManager = new LeaseManager(redis);
  const coordinator = new ResourceCoordinator(leaseManager);

  coordinator.registerResource('llm', { type: 'llm', model: 'gpt-4' });

  const req1 = await coordinator.request('llm', 'user1');
  assert.equal(req1.granted, true);

  const req2 = await coordinator.request('llm', 'user2');
  assert.equal(req2.granted, false);
  assert.equal(req2.reason, 'busy');

  await coordinator.release('llm', 'user1');

  const req3 = await coordinator.request('llm', 'user2');
  assert.equal(req3.granted, true);

  await coordinator.shutdown();
  await redis.close();
});

// ============ Health Endpoint Tests ============

test('HealthEndpoint basic checks', async () => {
  const health = new HealthEndpoint({ port: 0, serviceName: 'test', version: '1.0.0' });

  health.registerCheck('always-pass', async () => ({ ok: true }), { interval: 0 });
  health.registerCheck('always-fail', async () => { throw new Error('fail'); }, { interval: 0, critical: true });

  await health.runAllChecks();

  const h = health.getHealth();
  assert.equal(h.status, 'fail');
  assert.equal(h.components['always-pass'].status, 'pass');
  assert.equal(h.components['always-fail'].status, 'fail');

  await health.stop();
});

test('HealthEndpoint readiness/liveness', async () => {
  const health = new HealthEndpoint({ port: 0 });

  health.registerCheck('critical', async () => ({ ok: true }), { interval: 0 });
  await health.runAllChecks();

  const ready = health.getReadiness();
  assert.equal(ready.ready, true);

  const live = health.getLiveness();
  assert.equal(live.alive, true);

  await health.stop();
});

test('HealthChecks memory check', async () => {
  const check = HealthChecks.memory(2048);
  const result = await check();
  assert.ok(result.heapUsedMb);
  assert.ok(result.rssMb);
});

// ============ Namespace Manager Tests ============

test('NamespaceManager create/get/delete', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const nsManager = new NamespaceManager({ redis });

  const ns = await nsManager.createNamespace('tenant1', {
    quota: { budgetUsd: 50, maxWorkers: 2 },
  });

  assert.equal(ns.id, 'tenant1');
  assert.equal(ns.quota.budgetUsd, 50);

  const retrieved = nsManager.getNamespace('tenant1');
  assert.equal(retrieved.id, 'tenant1');

  const list = nsManager.listNamespaces();
  assert.equal(list.length, 1);

  const deleted = await nsManager.deleteNamespace('tenant1');
  assert.equal(deleted.deleted, true);

  await redis.close();
});

test('NamespaceManager execute with budget', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const nsManager = new NamespaceManager({ redis });
  await nsManager.createNamespace('tenant1', { quota: { budgetUsd: 10 } });

  const result = await nsManager.execute('tenant1', { fixtureClass: 'test-fixture', input: {} });
  assert.ok(result);
  assert.equal(result.namespace, 'tenant1');

  await redis.close();
});

test('NamespaceManager rate limiting', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const nsManager = new NamespaceManager({ redis });
  await nsManager.createNamespace('tenant1', { quota: { maxRunsPerMinute: 2 } });

  await nsManager.execute('tenant1', { fixtureClass: 'test', input: {} });
  await nsManager.execute('tenant1', { fixtureClass: 'test', input: {} });

  try {
    await nsManager.execute('tenant1', { fixtureClass: 'test', input: {} });
    assert.fail('Should have thrown rate limit error');
  } catch (err) {
    assert.ok(err.message.includes('Rate limited'));
  }

  await redis.close();
});

test('NamespacedStore isolation', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const nsManager = new NamespaceManager({ redis });
  await nsManager.createNamespace('ns1');
  await nsManager.createNamespace('ns2');

  const store1 = nsManager.getStore('ns1');
  const store2 = nsManager.getStore('ns2');

  await store1.set('key1', 'value1');
  await store2.set('key1', 'value2');

  assert.equal(await store1.get('key1'), 'value1');
  assert.equal(await store2.get('key1'), 'value2');

  await redis.close();
});

// ============ Cluster Manager Tests ============

test('ClusterManager start/stop', async () => {
  const cluster = new ClusterManager({ minWorkers: 1, maxWorkers: 2 });
  await cluster.start();

  const status = cluster.getStatus();
  assert.equal(status.totalWorkers, 1);
  assert.equal(status.minWorkers, 1);
  assert.equal(status.maxWorkers, 2);

  await cluster.stop();
  const status2 = cluster.getStatus();
  assert.equal(status2.totalWorkers, 0);
});

test('ClusterManager scale', async () => {
  const cluster = new ClusterManager({ minWorkers: 1, maxWorkers: 3 });
  await cluster.start();

  await cluster.scale(3);
  const status = cluster.getStatus();
  assert.equal(status.totalWorkers, 3);

  await cluster.scale(1);
  const status2 = cluster.getStatus();
  assert.equal(status2.totalWorkers, 1);

  await cluster.stop();
});

// ============ Runtime Initialization Tests ============

test('RuntimeConfig presets', () => {
  assert.ok(RuntimeConfig.development);
  assert.ok(RuntimeConfig.test);
  assert.ok(RuntimeConfig.production);

  const prod = RuntimeConfig.production({ redis: { host: 'redis.example.com' } });
  assert.equal(prod.redis.host, 'redis.example.com');
});

test('initializeRuntime development', async () => {
  const runtime = await initializeRuntime({ 
    ...RuntimeConfig.test, 
    health: { port: 0 },
    cluster: { minWorkers: 1, maxWorkers: 2 }
  });

  assert.ok(runtime.namespaceManager);
  assert.ok(runtime.clusterManager);
  assert.ok(runtime.healthEndpoint);
  assert.ok(runtime.defaultNamespace);

  const health = runtime.healthEndpoint.getHealth();
  assert.equal(health.service, 'metropolis');

  await runtime.shutdown();
});

test('namespaceMiddleware', async () => {
  const redis = new MockRedisAdapter();
  await redis.connect();

  const nsManager = new NamespaceManager({ redis });
  await nsManager.createNamespace('tenant1');

  const middleware = namespaceMiddleware(nsManager);

  const req = { headers: { 'x-namespace-id': 'tenant1' } };
  const res = { status: (c) => ({ json: (b) => ({ status: c, body: b }) }) };
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.namespace, 'tenant1');

  await redis.close();
});