import { createHash } from 'node:crypto';

export const LICENSE_LEDGER_VERSION = 'license-ledger/0.1.0';
export const TRAINING_DECISIONS = new Set(['approved', 'blocked', 'needs-review']);

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function hashReceipt(value) {
  return createHash('sha256').update(JSON.stringify(stable(value)), 'utf8').digest('hex');
}

function text(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${field} must be a non-empty string no longer than ${max} characters`);
  }
  return value.trim();
}

function url(value, field) {
  const result = text(value, field, 2_000);
  let parsed;
  try { parsed = new URL(result); } catch { throw new TypeError(`${field} must be a valid URL`); }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new TypeError(`${field} must use http(s)`);
  return result;
}

function date(value, field) {
  const result = text(value, field, 80);
  if (Number.isNaN(Date.parse(result))) throw new TypeError(`${field} must be a parseable date`);
  return result;
}

function normalizeReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) throw new TypeError('license receipt is required');
  const normalized = {
    schema: LICENSE_LEDGER_VERSION,
    provider: text(receipt.provider, 'licenseReceipt.provider', 120),
    model: text(receipt.model, 'licenseReceipt.model', 240),
    licenseId: text(receipt.licenseId, 'licenseReceipt.licenseId', 160),
    sourceUrl: url(receipt.sourceUrl, 'licenseReceipt.sourceUrl'),
    termsDate: date(receipt.termsDate, 'licenseReceipt.termsDate'),
    trainingAllowed: receipt.trainingAllowed,
    conclusion: text(receipt.conclusion, 'licenseReceipt.conclusion', 1_000),
    reviewedAt: date(receipt.reviewedAt, 'licenseReceipt.reviewedAt'),
    reviewedBy: text(receipt.reviewedBy, 'licenseReceipt.reviewedBy', 160),
    namingObligations: Array.isArray(receipt.namingObligations)
      ? receipt.namingObligations.map((item) => text(item, 'licenseReceipt.namingObligations[]', 240))
      : [],
  };
  if (!TRAINING_DECISIONS.has(normalized.trainingAllowed)) {
    throw new TypeError('licenseReceipt.trainingAllowed must be approved, blocked, or needs-review');
  }
  if (new Set(normalized.namingObligations).size !== normalized.namingObligations.length) {
    throw new Error('licenseReceipt.namingObligations must not contain duplicates');
  }
  return normalized;
}

export function createLicenseReceipt(receipt) {
  const normalized = normalizeReceipt(receipt);
  return { ...normalized, receiptHash: hashReceipt(normalized) };
}

export function validateLicenseReceipt(receipt, { provider, model, requireTrainingAllowed = false } = {}) {
  const normalized = normalizeReceipt(receipt);
  if (normalized.provider !== provider || normalized.model !== model) {
    throw new Error('license receipt provider/model does not match teacher');
  }
  if (receipt.receiptHash !== hashReceipt(normalized)) throw new Error('license receipt hash is invalid');
  if (requireTrainingAllowed && normalized.trainingAllowed !== 'approved') {
    throw new Error('license receipt does not approve training use');
  }
  return { ...normalized, receiptHash: receipt.receiptHash };
}

export function assertTrainingAllowed(receipt, identity) {
  return validateLicenseReceipt(receipt, { ...identity, requireTrainingAllowed: true });
}
