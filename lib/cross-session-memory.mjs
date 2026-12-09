// Cross-Session Memory — persists user preferences, past work, and open
// threads across conversations so the city remembers you between sessions.
// Built on top of the existing user-scoped Archivist/Store infrastructure.

import { Archivist } from './archivist.mjs';

export class CrossSessionMemory {
  constructor(store, user = 'anon') {
    this.store = store;
    this.user = user;
    this.archivist = new Archivist(store);
    this._loaded = false;
    this._profile = null;
    this._recentWork = null;
    this._openThreads = null;
  }

  async load() {
    if (this._loaded) return this;
    const [profile, recent, threads] = await Promise.all([
      this._loadProfile(),
      this._loadRecentWork(),
      this._loadOpenThreads(),
    ]);
    this._profile = profile;
    this._recentWork = recent;
    this._openThreads = threads;
    this._loaded = true;
    return this;
  }

  async _loadProfile() {
    const prefs = await this.store.get?.(`user:${this.user}:profile`) ?? {};
    return prefs;
  }

  async _loadRecentWork() {
    const memories = await this.archivist.list({ user: this.user });
    // Sort by createdAt desc, return last 5 runs/work items.
    const sorted = [...memories].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    return sorted.slice(0, 5);
  }

  async _loadOpenThreads() {
    const open = await this.store.get?.(`user:${this.user}:openThreads`) ?? [];
    return open;
  }

  get profile() { return this._profile ?? {}; }
  get recentWork() { return this._recentWork ?? []; }
  get openThreads() { return this._openThreads ?? []; }

  // Get a context summary to inject at the start of a new conversation.
  async contextSummary() {
    await this.load();
    const parts = [];
    if (this._profile?.name) parts.push(`User: ${this._profile.name}`);
    if (this._profile?.preferences) {
      parts.push(`Preferences: ${this._profile.preferences}`);
    }
    if (this._recentWork.length > 0) {
      parts.push(`Recent work: ${this._recentWork.map((m) => m.text?.slice(0, 100)).join('; ')}`);
    }
    if (this._openThreads.length > 0) {
      parts.push(`Open threads: ${this._openThreads.join('; ')}`);
    }
    return parts.length ? parts.join('\n') : '';
  }

  // Record a user preference (e.g., "prefers espresso over drip coffee").
  async setPreference(key, value) {
    await this.load();
    this._profile = this._profile ?? {};
    this._profile.preferences = this._profile.preferences ?? {};
    this._profile.preferences[key] = value;
    this._profile.updatedAt = Date.now();
    await this.store.set?.(`user:${this.user}:profile`, this._profile);
    return this._profile;
  }

  // Record work done in a session (for cross-session recall).
  async recordWork(text, { importance = 3, tags = [], type = 'work' } = {}) {
    await this.load();
    const entry = await this.archivist.record({
      type, text, importance, user: this.user, tags: [...tags, 'work'],
    });
    return entry;
  }

  // Mark a thread as open (to be resumed later).
  async openThread(threadId, description) {
    await this.load();
    const existing = this._openThreads ?? [];
    if (!existing.some((t) => t.id === threadId)) {
      existing.push({ id: threadId, description, openedAt: Date.now(), status: 'open' });
      await this.store.set?.(`user:${this.user}:openThreads`, existing);
      this._openThreads = existing;
    }
    return this._openThreads;
  }

  // Close an open thread.
  async closeThread(threadId) {
    await this.load();
    const existing = this._openThreads ?? [];
    const updated = existing.map((t) => t.id === threadId ? { ...t, status: 'closed', closedAt: Date.now() } : t);
    await this.store.set?.(`user:${this.user}:openThreads`, updated);
    this._openThreads = updated;
    return this._openThreads;
  }

  // Get open threads for this user.
  async getOpenThreads() {
    await this.load();
    return this._openThreads;
  }

  // Export all cross-session data for a user (GDPR data export).
  async export() {
    await this.load();
    return {
      user: this.user,
      profile: this._profile,
      recentWork: this._recentWork,
      openThreads: this._openThreads,
      exportedAt: Date.now(),
    };
  }

  // Delete all cross-session data for a user (GDPR right to deletion).
  async delete() {
    await this.store.delete?.(`user:${this.user}:profile`);
    await this.store.delete?.(`user:${this.user}:openThreads`);
    this._profile = null;
    this._recentWork = null;
    this._openThreads = null;
    this._loaded = false;
  }
}

export function makeCrossSessionMemory(store, user = 'anon') {
  return new CrossSessionMemory(store, user);
}
