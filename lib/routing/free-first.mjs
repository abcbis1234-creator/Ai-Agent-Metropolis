// Compatibility entry point for older callers. No static model availability,
// prices or provider rate-limit claims; delegate to the actual router.
import { routeModel, listRouteableModels } from '../model-router.mjs';
export const TIERS = Object.freeze([{ name:'local', cost:0 }, { name:'free-api', cost:null }, { name:'paid', cost:null }]);
export function route({ message, context = {} } = {}) { return routeModel(message, context); }
export function listAvailableModels() { return listRouteableModels(); }
export function getTier(name) { return TIERS.find(t=>t.name===name) ?? null; }
export function estimateCost(tierName) { return tierName === 'local' ? 0 : null; }
