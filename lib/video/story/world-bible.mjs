// World Bible — persistent town, character, and prop identities for the
// Metropolis 3D Story Engine. Ensures visual consistency across scenes and
// episodes by storing canonical definitions that every render references.

import { validateEpisode } from './schema.mjs';

// Default blocky R6-style character rig template.
function defaultCharacter(id, overrides = {}) {
  return {
    id,
    ...(overrides.name !== undefined && { name: overrides.name }),
    color: overrides.color ?? '#4f8cff',
    face_texture: overrides.face_texture ?? 'neutral',
    outfit: overrides.outfit ?? 'worker',
    ...(overrides.hat !== undefined && { hat: overrides.hat }),
    ...(overrides.skin !== undefined && { skin: overrides.skin }),
    height: overrides.height ?? 1.0,
    radius: overrides.radius ?? 0.4,
    walk_speed: overrides.walk_speed ?? 2.5,
    personality: overrides.personality ?? 'curious',
    voice_profile: overrides.voice_profile ?? 'default',
    voice: overrides.voice ?? overrides.voice_profile ?? 'default',
    outfit_colors: overrides.outfit_colors ?? {},
    relationships: overrides.relationships ?? {},
    canonical_facts: overrides.canonical_facts ?? [],
    animation_library: overrides.animation_library ?? ['walk', 'idle', 'talk', 'gesture', 'react'],
    continuity_constraints: overrides.continuity_constraints ?? {},
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}

// Default town block template.
function defaultTown(id, overrides = {}) {
  return {
    id,
    name: overrides.name ?? 'Metropolis',
    theme: overrides.theme ?? 'industrial',
    grid_size: overrides.grid_size ?? 8,
    building_height_min: overrides.building_height_min ?? 2,
    building_height_max: overrides.building_height_max ?? 6,
    street_width: overrides.street_width ?? 8,
    sidewalk_width: overrides.sidewalk_width ?? 2,
    palette: overrides.palette ?? ['#1f2937', '#374151', '#4b5563', '#6366f1', '#ec4899'],
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}

// Default reusable location template (one town square is enough for a pilot).
function defaultLocation(id, overrides = {}) {
  return {
    id,
    name: overrides.name ?? id,
    layout: overrides.layout ?? 'square',
    palette: overrides.palette ?? ['#1f2937', '#374151', '#6366f1'],
    props: overrides.props ?? ['lamp-post', 'bench', 'fountain'],
    sky: overrides.sky ?? 'day',
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}

export class WorldBible {
  constructor() {
    this.towns = new Map();
    this.characters = new Map();
    this.props = new Map();
    this.locations = new Map();
    this.version = '1.0.0';
  }

  // Register or update a town.
  upsertTown(id, data) {
    const existing = this.towns.get(id);
    const town = defaultTown(id, { ...existing, ...data, updated_at: Date.now() });
    this.towns.set(id, town);
    return town;
  }

  // Register or update a character.
  upsertCharacter(id, data) {
    const existing = this.characters.get(id);
    const character = defaultCharacter(id, { ...existing, ...data, updated_at: Date.now() });
    this.characters.set(id, character);
    return character;
  }

  // Register or update a prop.
  upsertProp(id, data) {
    const existing = this.props.get(id);
    const prop = {
      id,
      type: data.type ?? 'generic',
      model_path: data.model_path ?? null,
      color: data.color ?? '#6b7280',
      radius: data.radius ?? 0.3,
      height: data.height ?? 0.6,
      created_at: existing?.created_at ?? Date.now(),
      updated_at: Date.now(),
    };
    this.props.set(id, prop);
    return prop;
  }

  // Register or update a reusable location.
  upsertLocation(id, data) {
    const existing = this.locations.get(id);
    const location = defaultLocation(id, { ...existing, ...data, updated_at: Date.now() });
    this.locations.set(id, location);
    return location;
  }

  getTown(id) { return this.towns.get(id) ?? null; }
  getCharacter(id) { return this.characters.get(id) ?? null; }
  getProp(id) { return this.props.get(id) ?? null; }
  getLocation(id) { return this.locations.get(id) ?? null; }

  listTowns() { return [...this.towns.values()]; }
  listCharacters() { return [...this.characters.values()]; }
  listProps() { return [...this.props.values()]; }
  listLocations() { return [...this.locations.values()]; }

  // Validate that all characters referenced in an episode exist in the bible.
  validateEpisodeCharacters(episode) {
    const missing = [];
    for (const char of episode.characters) {
      if (!this.characters.has(char.id)) missing.push(char.id);
    }
    return { valid: missing.length === 0, missing };
  }

  toJSON() {
    return {
      version: this.version,
      towns: [...this.towns.values()],
      characters: [...this.characters.values()],
      props: [...this.props.values()],
      locations: [...this.locations.values()],
    };
  }

  static fromJSON(data) {
    const bible = new WorldBible();
    bible.version = data.version ?? '1.0.0';
    for (const t of data.towns ?? []) bible.towns.set(t.id, t);
    for (const c of data.characters ?? []) bible.characters.set(c.id, c);
    for (const p of data.props ?? []) bible.props.set(p.id, p);
    for (const l of data.locations ?? []) bible.locations.set(l.id, l);
    return bible;
  }
}

export function makeWorldBible() {
  return new WorldBible();
}
