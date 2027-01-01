// Baselines only. No combined Sentinel policy, tuning or promotion.
import { draw } from './fixtures.mjs';

export const POLICIES = Object.freeze(['none', 'all', 'random', 'fixed', 'risk-only', 'reach-only']);

export const budgeted = policy => policy !== 'none' && policy !== 'all';
const orderId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

// Same public barrier schedule for every finite-budget baseline: quotas arrive
// uniformly over the waves; unused quota carries forward. No future outputs.
export function allowedChecks(wave, waveCount, budget, used) {
  const unlocked = Math.ceil((wave + 1) * budget / waveCount);
  return Math.max(0, unlocked - used);
}

export function selectChecks(view) {
  const { policy, candidates, quota, randomSeed, wave } = view;
  if (!POLICIES.includes(policy) || !Number.isInteger(quota) || quota < 0) throw new Error('Invalid policy view');
  const ordered = [...candidates].sort((a, b) => {
    if (policy === 'risk-only') return b.warningScore - a.warningScore || orderId(a, b);
    if (policy === 'reach-only') return b.remainingDescendants - a.remainingDescendants || orderId(a, b);
    if (policy === 'random') {
      return draw(randomSeed, 'selection', wave, a.id) - draw(randomSeed, 'selection', wave, b.id) || orderId(a, b);
    }
    return orderId(a, b);
  });
  return ordered.slice(0, quota).map(n => n.id);
}
