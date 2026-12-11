/**
 * Lease Manager for Metropolis Distributed Runtime
 * TTL-based resource leases with automatic renewal and revocation
 */

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

export class LeaseManager extends EventEmitter {
  constructor(redis, options = {}) {
    super();
    this.redis = redis;
    this.prefix = options.prefix ?? 'lease:';
    this.defaultTtl = options.defaultTtl ?? 30000;
    this.renewalMargin = options.renewalMargin ?? 0.8;
    this.clockDriftTolerance = options.clockDriftTolerance ?? 1000;
    this.localLeases = new Map();
  }

  async acquire(key, owner, ttlMs = null) {
    const leaseId = this._generateLeaseId(key, owner);
    const ttl = ttlMs ?? this.defaultTtl;
    const lockValue = await this.redis.lock(`${this.prefix}${key}`, ttl, leaseId);
    if (!lockValue) return { acquired: false, leaseId: null };

    const expiry = Date.now() + ttl;
    const lease = { key, owner, leaseId, expiry, ttl, renewed: 0 };
    this.localLeases.set(leaseId, lease);
    this._scheduleRenewal(leaseId);
    return { acquired: true, leaseId, expiry };
  }

  async release(leaseId) {
    const lease = this.localLeases.get(leaseId);
    if (!lease) return { released: false, reason: 'not_found' };

    const success = await this.redis.unlock(`${this.prefix}${lease.key}`, leaseId);
    this._clearRenewal(leaseId);
    this.localLeases.delete(leaseId);
    return { released: success === 1, leaseId };
  }

  async renew(leaseId, ttlMs = null) {
    const lease = this.localLeases.get(leaseId);
    if (!lease) return { renewed: false, reason: 'not_found' };

    const ttl = ttlMs ?? lease.ttl;
    const success = await this.redis.extendLock(`${this.prefix}${lease.key}`, leaseId, ttl);
    if (!success) {
      this._clearRenewal(leaseId);
      this.localLeases.delete(leaseId);
      return { renewed: false, reason: 'lost' };
    }

    lease.expiry = Date.now() + ttl;
    lease.renewed++;
    this._scheduleRenewal(leaseId);
    return { renewed: true, leaseId, expiry: lease.expiry };
  }

  async status(leaseId) {
    const lease = this.localLeases.get(leaseId);
    if (!lease) return { active: false };
    const ttl = await this.redis.ttl(`${this.prefix}${lease.key}`);
    return {
      active: true,
      leaseId,
      key: lease.key,
      owner: lease.owner,
      expiry: lease.expiry,
      ttlRemaining: ttl,
      renewed: lease.renewed,
    };
  }

  async revoke(key, requester) {
    const lockKey = `lock:${this.prefix}${key}`;
    const current = await this.redis.get(lockKey);
    if (!current) return { revoked: false, reason: 'no_lease' };

    const [owner] = current.split(':');
    if (owner !== requester && requester !== 'admin') {
      return { revoked: false, reason: 'unauthorized' };
    }

    await this.redis.del(lockKey);
    for (const [lid, lease] of this.localLeases) {
      if (lease.key === key) {
        this._clearRenewal(lid);
        this.localLeases.delete(lid);
      }
    }
    return { revoked: true, key };
  }

  listLocal() {
    return [...this.localLeases.values()].map(l => ({
      leaseId: l.leaseId,
      key: l.key,
      owner: l.owner,
      expiry: l.expiry,
      ttlRemaining: l.expiry - Date.now(),
      renewed: l.renewed,
    }));
  }

  cleanup() {
    const now = Date.now();
    for (const [leaseId, lease] of this.localLeases) {
      if (lease.expiry < now) {
        this._clearRenewal(leaseId);
        this.localLeases.delete(leaseId);
      }
    }
  }

  _generateLeaseId(key, owner) {
    const hash = createHash('sha256').update(`${key}:${owner}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 16);
    return `${owner}:${hash}`;
  }

  _scheduleRenewal(leaseId) {
    const lease = this.localLeases.get(leaseId);
    if (!lease) return;

    const delay = Math.max(1000, lease.ttl * this.renewalMargin);
    if (lease.renewTimer) clearTimeout(lease.renewTimer);

    lease.renewTimer = setTimeout(async () => {
      const result = await this.renew(leaseId);
      if (!result.renewed) {
        this.emit('lease_lost', { leaseId, key: lease.key, owner: lease.owner });
      } else {
        this.emit('lease_renewed', { leaseId, expiry: result.expiry });
      }
    }, delay);
    // Background renewal must never keep the process alive on its own —
    // otherwise any acquired lease makes CLI/test processes hang forever.
    lease.renewTimer.unref?.();
  }

  _clearRenewal(leaseId) {
    const lease = this.localLeases.get(leaseId);
    if (lease?.renewTimer) {
      clearTimeout(lease.renewTimer);
      lease.renewTimer = null;
    }
  }

  async shutdown() {
    // Snapshot first: release() mutates localLeases during iteration.
    for (const leaseId of [...this.localLeases.keys()]) {
      try { await this.release(leaseId); } catch { this._clearRenewal(leaseId); }
    }
    for (const leaseId of [...this.localLeases.keys()]) this._clearRenewal(leaseId);
    this.localLeases.clear();
  }
}

export class ResourceCoordinator extends EventEmitter {
  constructor(leaseManager, options = {}) {
    super();
    this.leases = leaseManager;
    this.resources = new Map();
  }

  registerResource(resourceId, metadata = {}) {
    this.resources.set(resourceId, { metadata, currentLease: null });
  }

  async request(resourceId, requester, ttlMs = null, priority = 'normal') {
    const resource = this.resources.get(resourceId);
    if (!resource) throw new Error(`Unknown resource: ${resourceId}`);

    if (resource.currentLease) {
      const status = await this.leases.status(resource.currentLease);
      if (status.active && status.owner !== requester) {
        if (priority === 'high' && status.owner !== 'critical') {
          await this.leases.revoke(resourceId, 'admin');
        } else {
          return { granted: false, reason: 'busy', currentOwner: status.owner };
        }
      }
    }

    const result = await this.leases.acquire(resourceId, requester, ttlMs);
    if (result.acquired) {
      resource.currentLease = result.leaseId;
      this.leases.on('lease_lost', ({ leaseId }) => {
        if (resource.currentLease === leaseId) resource.currentLease = null;
      });
      return { granted: true, leaseId: result.leaseId, expiry: result.expiry };
    }
    return { granted: false, reason: 'lock_unavailable' };
  }

  async release(resourceId, requester) {
    const resource = this.resources.get(resourceId);
    if (!resource || !resource.currentLease) return { released: false };

    const status = await this.leases.status(resource.currentLease);
    if (status.active && status.owner !== requester && requester !== 'admin') {
      return { released: false, reason: 'unauthorized' };
    }

    const result = await this.leases.release(resource.currentLease);
    if (result.released) resource.currentLease = null;
    return result;
  }

  async shutdown() {
    await this.leases.shutdown();
    this.resources.clear();
  }

  async getStatus(resourceId) {
    const resource = this.resources.get(resourceId);
    if (!resource) return null;

    if (resource.currentLease) {
      const status = await this.leases.status(resource.currentLease);
      return { resourceId, ...resource.metadata, lease: status };
    }
    return { resourceId, ...resource.metadata, lease: null };
  }
}

export function createLeaseManager(redis, options) {
  return new LeaseManager(redis, options);
}

export function createResourceCoordinator(leaseManager, options) {
  return new ResourceCoordinator(leaseManager, options);
}