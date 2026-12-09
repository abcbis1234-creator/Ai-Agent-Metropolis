// Confidence Calibration — tracks per-task-type, per-model accuracy and
// calibrates raw confidence scores against historical performance.
// Every answer carries a raw confidence (from Critic/Council) and a
// calibrated confidence that reflects how often that model is actually
// right on that kind of task. Zero npm dependencies; persists via Store.

import { Store } from './store.mjs';

const DEFAULT_STORE_PATH = 'data/confidence-calibration.json';

// Calibration bucket: { taskType, model, predictions: [{confidence, correct}], total, correct }
class CalibrationBucket {
  constructor({ taskType, model }) {
    this.taskType = taskType;
    this.model = model;
    this.predictions = [];
    this.total = 0;
    this.correct = 0;
  }

  // Record a prediction: predicted confidence and whether it was correct.
  observe(confidence, correct) {
    this.predictions.push({ confidence, correct, ts: Date.now() });
    this.total += 1;
    if (correct) this.correct += 1;
    // Keep the last 1000 predictions per bucket to bound memory.
    if (this.predictions.length > 1000) this.predictions.shift();
  }

  // Accuracy = correct / total.
  accuracy() { return this.total ? this.correct / this.total : 0; }

  // Expected calibration error: mean(|confidence - correct|) over predictions.
  ece() {
    if (!this.predictions.length) return 0;
    const sum = this.predictions.reduce((s, p) => s + Math.abs(p.confidence - (p.correct ? 1 : 0)), 0);
    return sum / this.predictions.length;
  }

  // Calibrate a raw confidence score using this bucket's accuracy.
  // If the model says 0.9 but is right 0.7 of the time, calibrated = 0.7.
  calibrate(rawConfidence) {
    if (!this.total) return rawConfidence; // no history; trust the raw score
    const acc = this.accuracy();
    // Blend raw confidence with historical accuracy, weighted by data volume.
    const weight = Math.min(1, this.total / 50); // full weight after 50 observations
    return Number((rawConfidence * (1 - weight) + acc * weight).toFixed(3));
  }

  toJSON() {
    return {
      taskType: this.taskType,
      model: this.model,
      total: this.total,
      correct: this.correct,
      accuracy: Number(this.accuracy().toFixed(3)),
      ece: Number(this.ece().toFixed(3)),
    };
  }
}

// ConfidenceCalibration: one bucket per (taskType, model) pair.
export class ConfidenceCalibration {
  constructor(store) {
    this.store = store;
    this.buckets = new Map(); // key: `${taskType}|${model}` -> CalibrationBucket
    this._ready = this._load();
  }

  async _load() {
    try {
      const data = await this.store.get('calibration:buckets');
      if (data && Array.isArray(data)) {
        for (const b of data) {
          const bucket = new CalibrationBucket({ taskType: b.taskType, model: b.model });
          bucket.predictions = b.predictions ?? [];
          bucket.total = b.total ?? 0;
          bucket.correct = b.correct ?? 0;
          this.buckets.set(`${b.taskType}|${b.model}`, bucket);
        }
      }
    } catch { /* no calibration data yet */ }
  }

  async flush() {
    const data = [...this.buckets.values()].map((b) => b.toJSON());
    try {
      await this.store.set('calibration:buckets', data);
    } catch { /* best-effort persist */ }
  }

  key(taskType, model) { return `${taskType}|${model}`; }

  getBucket(taskType, model) {
    const k = this.key(taskType, model);
    if (!this.buckets.has(k)) {
      this.buckets.set(k, new CalibrationBucket({ taskType, model }));
    }
    return this.buckets.get(k);
  }

  // Record an outcome: predicted confidence and whether it was correct.
  async observe(taskType, model, confidence, correct) {
    const bucket = this.getBucket(taskType, model);
    bucket.observe(confidence, correct);
    await this.flush();
  }

  // Calibrate a raw confidence score for a given task type and model.
  calibrate(taskType, model, rawConfidence) {
    const bucket = this.getBucket(taskType, model);
    return bucket.calibrate(rawConfidence);
  }

  // Get calibration summary for all buckets (for dashboard).
  summary() {
    return [...this.buckets.values()].map((b) => b.toJSON());
  }

  // Label a confidence as high/medium/low based on calibrated score.
  label(calibrated) {
    if (calibrated >= 0.7) return 'high';
    if (calibrated >= 0.4) return 'medium';
    return 'low';
  }
}

export function makeConfidenceCalibration(store) {
  return new ConfidenceCalibration(store);
}
