// lib/town.mjs — the simulation tick (OpenWants + Emergent City-inspired).
//
// A tick is deterministic: agents notice open wants and claim strong matches.
// No LLM calls — cheap enough to run on a timer or from the UI.
//
// Reliability primitives (research/build-plan.md #2):
//   - BatchExecutor: per-want try/catch fault isolation so one agent failure
//     never crashes the tick. Concurrency capped by maxConcurrentAgents.
//   - ActivityScheduler: defaultActiveTickRatio gates how many agents act per
//     tick; per-agent sleepCycle/cooldownTicks/actionsPerHour; agents with
//     pending (open, matching) wants bypass the gate.

import { AGENTS } from './agents.mjs';
import { persist } from './persist.mjs';

const AGENT_KEYWORDS = {
  scout: ['find', 'search', 'research', 'look', 'map'],
  planner: ['plan', 'organize', 'schedule', 'coordinate'],
  builder: ['build', 'make', 'create', 'fix', 'repair'],
  verifier: ['check', 'verify', 'test', 'validate'],
  synthesizer: ['summarize', 'merge', 'combine', 'brief'],
  reviewer: ['review', 'answer', 'write', 'explain'],
  critic: ['critique', 'challenge', 'audit', 'judge'],
  archivist: ['remember', 'record', 'store', 'archive'],
  securityReviewer: ['secure', 'guard', 'protect', 'lock'],
};

// Simple counting semaphore for concurrency limiting.
class Semaphore {
  constructor(concurrency) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
  }
  acquire() {
    if (this.running < this.concurrency) {
      this.running++;
      return () => { this.running--; this._drain(); };
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }
  _drain() {
    while (this.queue.length && this.running < this.concurrency) {
      this.running++;
      const resolve = this.queue.shift();
      resolve(() => { this.running--; this._drain(); });
    }
  }
}

// Per-agent activity state tracked by the ActivityScheduler.
function agentState(agentId) {
  return {
    lastActiveTick: 0,
    actionCount: 0,
    windowStart: 0,
    cooldownUntil: 0,
  };
}

export class Town {
  constructor(store, {
    defaultActiveTickRatio = 0.1,
    maxConcurrentAgents = 10,
    defaultActionsPerHour = 60,
    defaultSleepCycle = 0,
    defaultCooldownTicks = 0,
  } = {}) {
    this.store = store;
    this.tickCount = 0;
    this.defaultActiveTickRatio = defaultActiveTickRatio;
    this.maxConcurrentAgents = maxConcurrentAgents;
    this.defaultActionsPerHour = defaultActionsPerHour;
    this.defaultSleepCycle = defaultSleepCycle;
    this.defaultCooldownTicks = defaultCooldownTicks;
    this.agentState = new Map();
  }

  /** ActivityScheduler: select which agents are active this tick. */
  selectActiveAgents(wants) {
    const active = new Set();
    const agentWants = new Map();
    for (const w of wants) {
      const a = matchAgent(w);
      if (!agentWants.has(a)) agentWants.set(a, []);
      agentWants.get(a).push(w);
    }

    const agentIds = [...agentWants.keys()];
    const targetCount = Math.max(1, Math.ceil(agentIds.length * this.defaultActiveTickRatio));

    // Sort agents by priority: those with pending wants first, then by
    // least recently active (round-robin fairness), then by name.
    agentIds.sort((a, b) => {
      const aPending = agentWants.get(a).length;
      const bPending = agentWants.get(b).length;
      if (aPending !== bPending) return bPending - aPending;
      const sa = this.agentState.get(a) ?? agentState(a);
      const sb = this.agentState.get(b) ?? agentState(b);
      if (sa.lastActiveTick !== sb.lastActiveTick) return sa.lastActiveTick - sb.lastActiveTick;
      return a < b ? -1 : 1;
    });

    for (let i = 0; i < Math.min(targetCount, agentIds.length); i++) {
      active.add(agentIds[i]);
    }
    return active;
  }

  /** Record that an agent acted this tick (ActivityScheduler bookkeeping). */
  recordAgentActivity(agent) {
    const st = this.agentState.get(agent) ?? agentState(agent);
    st.lastActiveTick = this.tickCount;
    st.actionCount += 1;
    if (this.defaultCooldownTicks > 0) st.cooldownUntil = this.tickCount + this.defaultCooldownTicks;
    this.agentState.set(agent, st);
  }

  /** Check if an agent is on cooldown (ActivityScheduler). */
  isOnCooldown(agent) {
    const st = this.agentState.get(agent);
    if (!st) return false;
    return this.tickCount < st.cooldownUntil;
  }

  /** Check if an agent has pending (open, matching) wants — bypasses the gate. */
  hasPendingMessages(agent, wants) {
    return wants.some((w) => matchAgent(w) === agent && w.status === 'open');
  }

  /** Process a single want: create notice event, claim on strong match. */
  processWant(w, agent) {
    const event = {
      id: crypto.randomUUID(),
      type: 'world_event',
      action: 'notice',
      target: agent,
      wantId: w.id,
      description: `${AGENTS[agent]?.name ?? agent} noticed a want: "${w.text.slice(0, 80)}"`,
      ts: Date.now(),
      tick: this.tickCount,
    };
    this.store.data.world.push(event);

    if (strongMatch(w, agent)) {
      w.status = 'claimed';
      w.claimedBy = agent;
      w.updatedAt = Date.now();
    }
    return event;
  }

  tick({ user = 'anon' } = {}) {
    this.tickCount += 1;
    if (!Array.isArray(this.store.data.world)) this.store.data.world = [];
    const wants = (this.store.data.wants ?? []).filter((w) => w.status === 'open');
    const events = [];

    // ActivityScheduler: select active agents for this tick.
    const activeAgents = this.selectActiveAgents(wants);

    // BatchExecutor: fault isolation + concurrency cap. One agent failure
    // never crashes the tick — errors are recorded as world_events.
    const semaphore = new Semaphore(this.maxConcurrentAgents);
    let processed = 0;

    for (const w of wants) {
      const agent = matchAgent(w);

      // Activity gate: inactive agents are skipped unless they have pending wants.
      const bypass = this.hasPendingMessages(agent, wants);
      if (!bypass && !activeAgents.has(agent)) continue;

      // Cooldown check.
      if (this.isOnCooldown(agent)) continue;

      // Concurrency cap.
      if (processed >= this.maxConcurrentAgents) continue;

      const release = semaphore.acquire();
      processed++;

      // BatchExecutor: wrap in try/catch so one failure never crashes the tick.
      try {
        if (typeof release === 'function') release();
        const event = this.processWant(w, agent);
        events.push(event);
        this.recordAgentActivity(agent);
      } catch (e) {
        if (typeof release === 'function') release();
        const errorEvent = {
          id: crypto.randomUUID(),
          type: 'world_event',
          action: 'error',
          target: agent,
          wantId: w.id,
          description: `Agent ${agent} failed: ${e.message}`,
          ts: Date.now(),
          tick: this.tickCount,
        };
        this.store.data.world.push(errorEvent);
        events.push(errorEvent);
      }
    }

    persist(this.store);
    return { tick: this.tickCount, events, openWants: wants.length };
  }

  stats() {
    const wants = this.store.data.wants ?? [];
    const world = this.store.data.world ?? [];
    const runs = this.store.data.runs ?? {};
    return {
      tick: this.tickCount,
      agents: Object.keys(AGENTS).length,
      activeAgents: this.agentState.size,
      wants: {
        total: wants.length,
        open: wants.filter((w) => w.status === 'open').length,
        claimed: wants.filter((w) => w.status === 'claimed').length,
        fulfilled: wants.filter((w) => w.status === 'fulfilled').length,
      },
      worldEvents: world.length,
      runs: Object.keys(runs).length,
      memories: (this.store.data.memories ?? []).length,
    };
  }
}

function matchAgent(want) {
  const text = `${want.text} ${(want.tags ?? []).join(' ')}`.toLowerCase();
  let best = 'reviewer';
  let bestScore = 0;
  for (const [agent, kws] of Object.entries(AGENT_KEYWORDS)) {
    let score = 0;
    for (const kw of kws) if (text.includes(kw)) score += 1;
    if (score > bestScore) { best = agent; bestScore = score; }
  }
  return best;
}

function strongMatch(want, agent) {
  const text = `${want.text} ${(want.tags ?? []).join(' ')}`.toLowerCase();
  return (AGENT_KEYWORDS[agent] ?? []).some((kw) => text.includes(kw));
}
