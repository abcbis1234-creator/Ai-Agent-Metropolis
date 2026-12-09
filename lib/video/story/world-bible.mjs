// World Bible for "In This City" — persistent town locations, props, lighting,
// and color palette. Reused across episodes so characters and settings stay
// visually consistent between scenes.

export const DEFAULT_COLOR_PALETTE = {
  sky: '#87CEEB',
  ground: '#8B4513',
  building_wall: '#D2B48C',
  building_roof: '#A0522D',
  sidewalk: '#A9A9A9',
  grass: '#228B22',
};

export const DEFAULT_LIGHTING = {
  ambient: 0x404040,
  directional: 0xFFFFFF,
  directional_intensity: 1.0,
  shadow: true,
};

export const VALID_LOCATIONS = new Set([
  'street', 'kitchen', 'bedroom', 'school', 'park', 'comment-section',
  'haystack', 'moon', 'shark-mouth',
]);

export const LOCATION_PROPS = {
  street: ['pavement', 'streetlamp', 'fire-hydrant', 'mailbox'],
  kitchen: ['counter', 'fridge', 'stove', 'sink'],
  bedroom: ['bed', 'nightstand', 'lamp', 'window'],
  school: ['desk', 'blackboard', 'locker', 'door'],
  park: ['tree', 'bench', 'fountain', 'path'],
  'comment-section': ['speech-bubble', 'like-button', 'reply-arrow'],
  haystack: ['hay-bale', 'needle', 'pitchfork'],
  moon: ['crater', 'flag', 'rover'],
  'shark-mouth': ['tooth', 'tongue', 'gum'],
};

export const WORLD_REGISTRY = new Map();

export function WorldSpec({ town_id, locations = defaultLocations(), lighting = DEFAULT_LIGHTING, color_palette = DEFAULT_COLOR_PALETTE } = {}) {
  if (!town_id || typeof town_id !== 'string') throw new Error('town_id required');
  if (!Array.isArray(locations) || locations.length === 0) throw new Error('locations must be non-empty array');

  for (const loc of locations) {
    if (!VALID_LOCATIONS.has(loc.id)) throw new Error(`invalid location: ${loc.id}`);
  }

  const spec = {
    town_id,
    lighting,
    color_palette,
    locations: locations.map((loc) => ({
      id: loc.id,
      name: String(loc.name ?? loc.id),
      geometry: loc.geometry ?? { type: 'box', size: [10, 5, 10] },
      props: Array.isArray(loc.props) ? loc.props : (LOCATION_PROPS[loc.id] ?? []),
    })),
    created_at: new Date().toISOString(),
  };

  WORLD_REGISTRY.set(town_id, spec);
  return spec;
}

export function getWorld(town_id) {
  const spec = WORLD_REGISTRY.get(town_id);
  if (!spec) throw new Error(`unknown town: ${town_id}`);
  return spec;
}

export function defaultLocations() {
  return [
    { id: 'street', name: 'Main Street', geometry: { type: 'box', size: [50, 3, 50] } },
    { id: 'school', name: 'School Building', geometry: { type: 'box', size: [30, 15, 20] } },
    { id: 'park', name: 'Town Park', geometry: { type: 'box', size: [40, 2, 40] } },
  ];
}

export function createDefaultWorld() {
  return WorldSpec({ town_id: 'metropolis-city', locations: defaultLocations() });
}

export function listTowns() {
  return [...WORLD_REGISTRY.entries()].map(([id, spec]) => ({
    town_id: id,
    location_count: spec.locations.length,
    palette: spec.color_palette,
  }));
}
