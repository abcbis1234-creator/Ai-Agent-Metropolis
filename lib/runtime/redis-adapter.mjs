/**
 * Redis Adapter for Metropolis Distributed Runtime
 * Provides pub/sub, distributed locks, and key-value with TTL
 * Zero external deps - uses native Node.js net module
 */

import { createConnection } from 'node:net';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';

const DEFAULT_HOST = process.env.REDIS_HOST ?? '127.0.0.1';
const DEFAULT_PORT = Number(process.env.REDIS_PORT ?? 6379);
const DEFAULT_DB = Number(process.env.REDIS_DB ?? 0);
const COMMAND_TIMEOUT = Number(process.env.REDIS_CMD_TIMEOUT ?? 5000);

class RedisCommandError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = 'RedisCommandError';
  }
}

function encodeBulk(str) {
  const buf = Buffer.from(str, 'utf8');
  return Buffer.concat([Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from('\r\n')]);
}

function encodeArray(parts) {
  const chunks = [Buffer.from(`*${parts.length}\r\n`)];
  for (const p of parts) chunks.push(encodeBulk(p));
  return Buffer.concat(chunks);
}

function parseSimple(buf) {
  const str = buf.toString('utf8');
  if (str[0] === '+') return { type: 'simple', value: str.slice(1, -2) };
  if (str[0] === '-') throw new RedisCommandError(str.slice(1, -2), 'ERR');
  if (str[0] === ':') return { type: 'int', value: parseInt(str.slice(1, -2), 10) };
  if (str[0] === '$') {
    const len = parseInt(str.slice(1, str.indexOf('\r')), 10);
    if (len === -1) return { type: 'null', value: null };
    return { type: 'bulk', len };
  }
  if (str[0] === '*') {
    const count = parseInt(str.slice(1, str.indexOf('\r')), 10);
    return { type: 'array', count };
  }
  throw new Error(`Unknown Redis reply: ${str[0]}`);
}

export class RedisAdapter extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = options.host ?? DEFAULT_HOST;
    this.port = options.port ?? DEFAULT_PORT;
    this.db = options.db ?? DEFAULT_DB;
    this.password = options.password ?? process.env.REDIS_PASSWORD ?? null;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
    this.seq = 0;
    this.subscriptions = new Map();
    this.connected = false;
    this.connecting = false;
    this.reconnectTimer = null;
    this.maxRetries = options.maxRetries ?? 10;
    this.retryDelay = options.retryDelay ?? 1000;
  }

  async connect() {
    if (this.connected || this.connecting) return;
    this.connecting = true;

    return new Promise((resolve, reject) => {
      this.socket = createConnection({ host: this.host, port: this.port }, () => {
        this.connecting = false;
        this._sendAuth().then(() => this._selectDb()).then(() => {
          this.connected = true;
          this.emit('connect');
          resolve();
        }).catch(reject);
      });

      this.socket.on('data', (chunk) => this._onData(chunk));
      this.socket.on('error', (err) => {
        if (this.connecting) {
          this.connecting = false;
          reject(err);
        }
        this.emit('error', err);
      });
      this.socket.on('close', () => {
        this.connected = false;
        this.emit('close');
        this._scheduleReconnect();
      });
      this.socket.on('timeout', () => this.socket.destroy(new Error('Connection timeout')));
    });
  }

  async _sendAuth() {
    if (!this.password) return;
    const reply = await this._sendCommand('AUTH', this.password);
    if (reply.type !== 'simple' || reply.value !== 'OK') {
      throw new RedisCommandError('Authentication failed');
    }
  }

  async _selectDb() {
    if (this.db === 0) return;
    const reply = await this._sendCommand('SELECT', String(this.db));
    if (reply.type !== 'simple' || reply.value !== 'OK') {
      throw new RedisCommandError('SELECT failed');
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    let attempts = 0;
    this.reconnectTimer = setInterval(async () => {
      attempts++;
      if (attempts > this.maxRetries) {
        clearInterval(this.reconnectTimer);
        this.reconnectTimer = null;
        this.emit('reconnect_failed');
        return;
      }
      try {
        await this.connect();
        clearInterval(this.reconnectTimer);
        this.reconnectTimer = null;
      } catch {
        // retry
      }
    }, this.retryDelay);
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length > 0) {
      const reply = this._tryParseReply();
      if (!reply) break;
      this._handleReply(reply);
    }
  }

  _tryParseReply() {
    if (this.buffer.length < 3) return null;
    const first = this.buffer[0];
    if (first === 0x2b || first === 0x2d || first === 0x3a) { // + - :
      const idx = this.buffer.indexOf('\r\n');
      if (idx === -1) return null;
      const reply = parseSimple(this.buffer.slice(0, idx + 2));
      this.buffer = this.buffer.slice(idx + 2);
      return reply;
    }
    if (first === 0x24) { // $
      const idx = this.buffer.indexOf('\r\n');
      if (idx === -1) return null;
      const header = this.buffer.slice(0, idx + 2).toString('utf8');
      const len = parseInt(header.slice(1, -2), 10);
      if (len === -1) {
        this.buffer = this.buffer.slice(idx + 2);
        return { type: 'null', value: null };
      }
      if (this.buffer.length < idx + 2 + len + 2) return null;
      const value = this.buffer.slice(idx + 2, idx + 2 + len);
      this.buffer = this.buffer.slice(idx + 2 + len + 2);
      return { type: 'bulk', value: value.toString('utf8') };
    }
    if (first === 0x2a) { // *
      const idx = this.buffer.indexOf('\r\n');
      if (idx === -1) return null;
      const header = this.buffer.slice(0, idx + 2).toString('utf8');
      const count = parseInt(header.slice(1, -2), 10);
      if (count === -1) {
        this.buffer = this.buffer.slice(idx + 2);
        return { type: 'null', value: null };
      }
      this.buffer = this.buffer.slice(idx + 2);
      const elements = [];
      for (let i = 0; i < count; i++) {
        const elem = this._tryParseReply();
        if (!elem) { this.buffer = Buffer.concat([Buffer.from(header + '\r\n'), this.buffer]); return null; }
        elements.push(elem.value ?? elem);
      }
      return { type: 'array', value: elements };
    }
    return null;
  }

  _handleReply(reply) {
    // Handle pub/sub messages
    if (reply.type === 'array' && reply.value[0] === 'message') {
      const [, channel, message] = reply.value;
      const handlers = this.subscriptions.get(channel);
      if (handlers) handlers.forEach(cb => cb(message));
      return;
    }
    if (reply.type === 'array' && reply.value[0] === 'pmessage') {
      const [, pattern, channel, message] = reply.value;
      const handlers = this.subscriptions.get(pattern);
      if (handlers) handlers.forEach(cb => cb({ channel, message }));
      return;
    }

    // Handle command responses
    const id = reply.id ?? this._getOldestPending();
    if (id && this.pending.has(id)) {
      const { resolve, reject } = this.pending.get(id);
      this.pending.delete(id);
      if (reply.type === 'error') reject(new RedisCommandError(reply.value));
      else resolve(reply.value);
    }
  }

  _getOldestPending() {
    for (const [id] of this.pending) return id;
    return null;
  }

  _sendCommand(...args) {
    return new Promise((resolve, reject) => {
      if (!this.connected) return reject(new Error('Not connected'));
      const id = ++this.seq;
      const cmd = encodeArray(args.map(String));
      this.pending.set(id, { resolve, reject, timer: setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Command timeout'));
      }, COMMAND_TIMEOUT) });
      this.socket.write(cmd);
    });
  }

  // ============ Key-Value ============

  async set(key, value, ttlMs = null) {
    const args = ['SET', key, String(value)];
    if (ttlMs) args.push('PX', String(ttlMs));
    return this._sendCommand(...args);
  }

  async get(key) {
    return this._sendCommand('GET', key);
  }

  async del(key) {
    return this._sendCommand('DEL', key);
  }

  async exists(key) {
    return this._sendCommand('EXISTS', key);
  }

  async expire(key, ttlMs) {
    return this._sendCommand('PEXPIRE', key, String(ttlMs));
  }

  async ttl(key) {
    return this._sendCommand('PTTL', key);
  }

  async incr(key) {
    return this._sendCommand('INCR', key);
  }

  async decr(key) {
    return this._sendCommand('DECR', key);
  }

  // ============ Hash ============

  async hset(key, field, value) {
    return this._sendCommand('HSET', key, field, String(value));
  }

  async hget(key, field) {
    return this._sendCommand('HGET', key, field);
  }

  async hgetall(key) {
    const arr = await this._sendCommand('HGETALL', key);
    const out = {};
    for (let i = 0; i < arr.length; i += 2) out[arr[i]] = arr[i + 1];
    return out;
  }

  async hdel(key, ...fields) {
    return this._sendCommand('HDEL', key, ...fields);
  }

  // ============ Sorted Sets (for leaderboards, priority queues) ============

  async zadd(key, score, member) {
    return this._sendCommand('ZADD', key, String(score), member);
  }

  async zrem(key, member) {
    return this._sendCommand('ZREM', key, member);
  }

  async zrange(key, start, stop, withScores = false) {
    const args = ['ZRANGE', key, String(start), String(stop)];
    if (withScores) args.push('WITHSCORES');
    return this._sendCommand(...args);
  }

  async zrevrange(key, start, stop, withScores = false) {
    const args = ['ZREVRANGE', key, String(start), String(stop)];
    if (withScores) args.push('WITHSCORES');
    return this._sendCommand(...args);
  }

  async zrank(key, member) {
    return this._sendCommand('ZRANK', key, member);
  }

  async zscore(key, member) {
    return this._sendCommand('ZSCORE', key, member);
  }

  // ============ Pub/Sub ============

  async subscribe(channel, callback) {
    if (!this.subscriptions.has(channel)) this.subscriptions.set(channel, new Set());
    this.subscriptions.get(channel).add(callback);
    if (this.subscriptions.get(channel).size === 1) {
      await this._sendCommand('SUBSCRIBE', channel);
    }
  }

  async unsubscribe(channel, callback) {
    const handlers = this.subscriptions.get(channel);
    if (!handlers) return;
    handlers.delete(callback);
    if (handlers.size === 0) {
      this.subscriptions.delete(channel);
      await this._sendCommand('UNSUBSCRIBE', channel);
    }
  }

  async psubscribe(pattern, callback) {
    if (!this.subscriptions.has(pattern)) this.subscriptions.set(pattern, new Set());
    this.subscriptions.get(pattern).add(callback);
    if (this.subscriptions.get(pattern).size === 1) {
      await this._sendCommand('PSUBSCRIBE', pattern);
    }
  }

  async publish(channel, message) {
    return this._sendCommand('PUBLISH', channel, String(message));
  }

  // ============ Distributed Locks ============

  async lock(key, ttlMs = 10000, owner = null) {
    const lockKey = `lock:${key}`;
    const lockValue = owner ?? `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const result = await this._sendCommand('SET', lockKey, lockValue, 'PX', String(ttlMs), 'NX');
    return result === 'OK' ? lockValue : null;
  }

  async unlock(key, owner) {
    const lockKey = `lock:${key}`;
    // Lua script for atomic check-and-delete
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `;
    return this._sendCommand('EVAL', script, '1', lockKey, owner);
  }

  async extendLock(key, owner, ttlMs) {
    const lockKey = `lock:${key}`;
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("PEXPIRE", KEYS[1], ARGV[2])
      else
        return 0
      end
    `;
    return this._sendCommand('EVAL', script, '1', lockKey, owner, String(ttlMs));
  }

  // ============ Rate Limiting ============

  async rateLimit(key, limit, windowMs) {
    const now = Date.now();
    const windowStart = now - windowMs;
    const pipeKey = `ratelimit:${key}`;
    // Use sorted set with timestamps as scores
    await this._sendCommand('ZREMRANGEBYSCORE', pipeKey, '0', String(windowStart));
    const count = await this._sendCommand('ZCARD', pipeKey);
    if (count >= limit) {
      const oldest = await this._sendCommand('ZRANGE', pipeKey, '0', '0', 'WITHSCORES');
      const resetAt = oldest.length ? parseInt(oldest[1], 10) + windowMs : now + windowMs;
      return { allowed: false, limit, remaining: 0, resetAt };
    }
    const member = `${now}:${Math.random().toString(36).slice(2)}`;
    await this._sendCommand('ZADD', pipeKey, String(now), member);
    await this._sendCommand('PEXPIRE', pipeKey, String(windowMs));
    return { allowed: true, limit, remaining: limit - count - 1, resetAt: now + windowMs };
  }

  // ============ Leader Election ============

  async electLeader(electionName, candidateId, ttlMs = 10000) {
    const key = `election:${electionName}`;
    const lockValue = await this.lock(key, ttlMs, candidateId);
    if (lockValue) return { elected: true, leader: candidateId };
    const current = await this.get(key);
    return { elected: false, leader: current };
  }

  async resignLeader(electionName, candidateId) {
    const key = `election:${electionName}`;
    return this.unlock(key, candidateId);
  }

  // ============ Health ============

  async ping() {
    return this._sendCommand('PING');
  }

  async info(section = '') {
    return this._sendCommand('INFO', section);
  }

  async close() {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
    this.pending.forEach(({ reject, timer }) => {
      clearTimeout(timer);
      reject(new Error('Connection closed'));
    });
    this.pending.clear();
  }
}

export function createRedisAdapter(options) {
  return new RedisAdapter(options);
}

// For testing without Redis - in-memory mock
export class MockRedisAdapter extends EventEmitter {
  constructor() {
    super();
    this.store = new Map();
    this.locks = new Map();
    this.pubsub = new Map();
    this.connected = true;
  }

  async connect() { this.connected = true; this.emit('connect'); }

  async set(key, value, ttlMs = null) {
    this.store.set(key, { value: String(value), expiry: ttlMs ? Date.now() + ttlMs : null });
    return 'OK';
  }

  async get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiry && Date.now() > entry.expiry) { this.store.delete(key); return null; }
    return entry.value;
  }

  async del(key) { this.store.delete(key); return 1; }
  async exists(key) { return this.store.has(key) ? 1 : 0; }
  async expire(key, ttlMs) { const e = this.store.get(key); if (e) { e.expiry = Date.now() + ttlMs; return 1; } return 0; }
  async incr(key) { const v = parseInt((await this.get(key)) ?? '0', 10) + 1; await this.set(key, v); return v; }

  async hset(key, field, value) {
    if (!this.store.has(key)) this.store.set(key, { value: {}, expiry: null });
    this.store.get(key).value[field] = String(value);
    return 1;
  }
  async hget(key, field) { const e = this.store.get(key); return e?.value?.[field] ?? null; }
  async hgetall(key) { const e = this.store.get(key); return e?.value ?? {}; }

  async zadd(key, score, member) {
    if (!this.store.has(key)) this.store.set(key, { value: new Map(), expiry: null });
    this.store.get(key).value.set(member, parseFloat(score));
    return 1;
  }
  async zrem(key, member) { const e = this.store.get(key); if (e?.value?.delete(member)) return 1; return 0; }
  async zrange(key, start, stop, withScores) {
    const e = this.store.get(key); if (!e) return [];
    const sorted = [...e.value.entries()].sort((a, b) => a[1] - b[1]);
    const slice = sorted.slice(start, stop === -1 ? undefined : stop + 1);
    return withScores ? slice.flatMap(([m, s]) => [m, String(s)]) : slice.map(([m]) => m);
  }

  async zrevrange(key, start, stop, withScores) {
    const e = this.store.get(key); if (!e) return [];
    const sorted = [...e.value.entries()].sort((a, b) => b[1] - a[1]);
    const slice = sorted.slice(start, stop === -1 ? undefined : stop + 1);
    return withScores ? slice.flatMap(([m, s]) => [m, String(s)]) : slice.map(([m]) => m);
  }

  async zrank(key, member) {
    const e = this.store.get(key); if (!e) return null;
    const sorted = [...e.value.entries()].sort((a, b) => a[1] - b[1]);
    return sorted.findIndex(([m]) => m === member);
  }

  async ttl(key) {
    const entry = this.store.get(key);
    if (!entry || !entry.expiry) return -2;
    const remaining = entry.expiry - Date.now();
    return remaining > 0 ? remaining : -2;
  }

  async extendLock(key, owner, ttlMs) {
    const lockKey = `lock:${key}`;
    const lock = this.locks.get(lockKey);
    if (!lock || lock.owner !== owner) return 0;
    lock.expiry = Date.now() + parseInt(ttlMs);
    // Also update in main store
    const entry = this.store.get(lockKey);
    if (entry) entry.expiry = lock.expiry;
    return 1;
  }

  async subscribe(channel, cb) { if (!this.pubsub.has(channel)) this.pubsub.set(channel, new Set()); this.pubsub.get(channel).add(cb); }
  async unsubscribe(channel, cb) { this.pubsub.get(channel)?.delete(cb); }
  async publish(channel, msg) { this.pubsub.get(channel)?.forEach(cb => cb(msg)); return 1; }

  async lock(key, ttlMs, owner) {
    const lockKey = `lock:${key}`;
    const lockValue = owner ?? `mock:${Date.now()}`;
    if (this.locks.has(lockKey)) return null;
    this.locks.set(lockKey, { owner: lockValue, expiry: Date.now() + ttlMs });
    // Also store in main store so get() can find it
    this.store.set(lockKey, { value: lockValue, expiry: Date.now() + ttlMs });
    return lockValue;
  }
  async unlock(key, owner) { const lockKey = `lock:${key}`; const l = this.locks.get(lockKey); if (l?.owner === owner) { this.locks.delete(lockKey); this.store.delete(lockKey); return 1; } return 0; }

  async rateLimit(key, limit, windowMs) {
    const now = Date.now();
    const entries = (this.store.get(`ratelimit:${key}`)?.value ?? []).filter(([ts]) => ts > now - windowMs);
    if (entries.length >= limit) return { allowed: false, limit, remaining: 0, resetAt: now + windowMs };
    entries.push([now, Math.random()]);
    this.store.set(`ratelimit:${key}`, { value: entries, expiry: now + windowMs });
    return { allowed: true, limit, remaining: limit - entries.length, resetAt: now + windowMs };
  }

  async ping() { return 'PONG'; }
  async close() { this.connected = false; }
}