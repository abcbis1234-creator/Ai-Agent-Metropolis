/**
 * Consistent Hashing Shard Router for Metropolis
 * Distributes keys across shards with minimal reshuffling on scaling
 */

const VIRTUAL_NODES = 160;

export class ShardRouter {
  constructor(shards = [], options = {}) {
    this.virtualNodes = options.virtualNodes ?? VIRTUAL_NODES;
    this.hashFn = options.hashFn ?? this._defaultHash;
    this.ring = [];
    this.shardMap = new Map();
    this._rebuild(shards);
  }

  _defaultHash(key) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  _rebuild(shards) {
    this.ring = [];
    this.shardMap.clear();
    for (const shard of shards) {
      const id = shard.id ?? shard;
      this.shardMap.set(id, shard);
      for (let i = 0; i < this.virtualNodes; i++) {
        const hash = this.hashFn(`${id}:vn${i}`);
        this.ring.push({ hash, shardId: id });
      }
    }
    this.ring.sort((a, b) => a.hash - b.hash);
  }

  getShard(key) {
    if (this.ring.length === 0) return null;
    const hash = this.hashFn(key);
    let idx = this.ring.findIndex(node => node.hash >= hash);
    if (idx === -1) idx = 0;
    return this.shardMap.get(this.ring[idx].shardId);
  }

  getReplicas(key, count = 2) {
    if (this.ring.length === 0) return [];
    const hash = this.hashFn(key);
    let idx = this.ring.findIndex(node => node.hash >= hash);
    if (idx === -1) idx = 0;

    const result = [];
    const seen = new Set();
    for (let i = 0; i < this.ring.length && result.length < count; i++) {
      const node = this.ring[(idx + i) % this.ring.length];
      if (!seen.has(node.shardId)) {
        seen.add(node.shardId);
        result.push(this.shardMap.get(node.shardId));
      }
    }
    return result;
  }

  addShard(shard) {
    const id = shard.id ?? shard;
    if (this.shardMap.has(id)) return false;
    this.shardMap.set(id, shard);
    for (let i = 0; i < this.virtualNodes; i++) {
      const hash = this.hashFn(`${id}:vn${i}`);
      const insertIdx = this.ring.findIndex(node => node.hash >= hash);
      if (insertIdx === -1) this.ring.push({ hash, shardId: id });
      else this.ring.splice(insertIdx, 0, { hash, shardId: id });
    }
    return true;
  }

  removeShard(shardId) {
    if (!this.shardMap.has(shardId)) return false;
    this.shardMap.delete(shardId);
    this.ring = this.ring.filter(node => node.shardId !== shardId);
    return true;
  }

  getAllShards() {
    return [...this.shardMap.values()];
  }

  get size() {
    return this.shardMap.size;
  }

  getDistribution(sampleKeys = 10000) {
    const counts = new Map();
    for (let i = 0; i < sampleKeys; i++) {
      const shard = this.getShard(`key:${i}`);
      if (shard) counts.set(shard.id, (counts.get(shard.id) ?? 0) + 1);
    }
    const total = sampleKeys;
    const expected = total / this.shardMap.size;
    const stats = {};
    for (const [id, count] of counts) {
      stats[id] = { count, percentage: (count / total * 100).toFixed(2), deviation: ((count - expected) / expected * 100).toFixed(2) };
    }
    return { total, expected, stats };
  }
}

export class ShardedStore {
  constructor(router, adapters) {
    this.router = router;
    this.adapters = new Map();
    for (const adapter of adapters) {
      this.adapters.set(adapter.id, adapter);
    }
  }

  _getAdapter(shardId) {
    const adapter = this.adapters.get(shardId);
    if (!adapter) throw new Error(`No adapter for shard ${shardId}`);
    return adapter;
  }

  async set(key, value, ttlMs = null) {
    const shard = this.router.getShard(key);
    if (!shard) throw new Error('No shards available');
    return this._getAdapter(shard.id).set(key, value, ttlMs);
  }

  async get(key) {
    const shard = this.router.getShard(key);
    if (!shard) return null;
    return this._getAdapter(shard.id).get(key);
  }

  async del(key) {
    const shard = this.router.getShard(key);
    if (!shard) return 0;
    return this._getAdapter(shard.id).del(key);
  }

  async exists(key) {
    const shard = this.router.getShard(key);
    if (!shard) return 0;
    return this._getAdapter(shard.id).exists(key);
  }

  async mget(keys) {
    const byShard = new Map();
    for (const key of keys) {
      const shard = this.router.getShard(key);
      if (!shard) continue;
      if (!byShard.has(shard.id)) byShard.set(shard.id, []);
      byShard.get(shard.id).push(key);
    }

    const results = {};
    for (const [shardId, shardKeys] of byShard) {
      const adapter = this._getAdapter(shardId);
      if (adapter.mget) {
        const vals = await adapter.mget(shardKeys);
        for (let i = 0; i < shardKeys.length; i++) results[shardKeys[i]] = vals[i];
      } else {
        for (const k of shardKeys) results[k] = await adapter.get(k);
      }
    }
    return keys.map(k => results[k] ?? null);
  }

  async mset(entries, ttlMs = null) {
    const byShard = new Map();
    for (const [key, value] of entries) {
      const shard = this.router.getShard(key);
      if (!shard) continue;
      if (!byShard.has(shard.id)) byShard.set(shard.id, []);
      byShard.get(shard.id).push([key, value]);
    }

    for (const [shardId, shardEntries] of byShard) {
      const adapter = this._getAdapter(shardId);
      if (adapter.mset) await adapter.mset(shardEntries, ttlMs);
      else for (const [k, v] of shardEntries) await adapter.set(k, v, ttlMs);
    }
  }

  async setReplicated(key, value, ttlMs = null, replicas = 2) {
    const shards = this.router.getReplicas(key, replicas);
    await Promise.all(shards.map(s => this._getAdapter(s.id).set(key, value, ttlMs)));
  }

  async getReplicated(key, replicas = 2) {
    const shards = this.router.getReplicas(key, replicas);
    for (const shard of shards) {
      const val = await this._getAdapter(shard.id).get(key);
      if (val !== null) return val;
    }
    return null;
  }
}

export function createShardRouter(shards, options) {
  return new ShardRouter(shards, options);
}

export function createShardedStore(router, adapters) {
  return new ShardedStore(router, adapters);
}