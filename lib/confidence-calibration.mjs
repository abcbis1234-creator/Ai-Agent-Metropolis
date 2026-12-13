// Confidence calibration — calibrates critic confidence against historical
// accuracy per (taskType, model). Buckets persist in the Store so calibration
// survives restarts and improves over time.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = ROOT + '/../data';
const CALIBRATION_FILE = DATA_DIR + '/calibration.json';

function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

// Calibration bucket per (taskType, model).
class CalibrationBucket {
  constructor(taskType, model) {
    this.taskType = taskType;
    this.model = model;
    this.total = 0;
    this.correct = 0;
    this.sumRaw = 0;
    this.sumCorrect = 0;
  }

  // Record an outcome: predicted confidence (0-1) and whether it was correct.
  observe(rawConfidence, correct) {
    this.total += 1;
    this.sumRaw += rawConfidence;
    this.sumCorrect += correct ? 1 : 0;
    if (correct) this.correct += 1;
  }

  accuracy() { return this.total ? this.correct / this.total : 0; }

  // Expected calibration error: mean(|confidence - correct|).
  ece() {
    if (!this.total) return 0;
    // Approximate from sums: assume errors spread evenly.
    const meanConf = this.sumRaw / this.total;
    const meanCorrect = this.correct / this.total;
    return Math.abs(meanConf - meanCorrect);
  }

  // Calibrate a raw confidence score using historical accuracy.
  // Blends raw confidence with historical accuracy, weighted by data volume.
  calibrate(rawConfidence) {
    if (!this.total) return clamp(rawConfidence, 0, 1);
    const weight = Math.min(1, this.total / 50); // full weight after 50 observations
    const acc = this.accuracy();
    const calibrated = rawConfidence * (1 - weight) + acc * weight;
    return clamp(calibrated, 0, 1);
  }

  label(calibrated) {
    if (calibrated >= 0.7) return 'high';
    if (calibrated >= 0.4) return 'medium';
    return 'low';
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

// ConfidenceCalibration: one bucket per (taskType, model) pair, persisted to disk.
export class ConfidenceCalibration {
  constructor(store) {
    this.store = store;
    this.buckets = new Map(); // key: `${taskType}|${model}` -> CalibrationBucket
    this._ready = this._load();
  }

  async _load() {
    try {
      const raw = await readFile(CALIBRATION_FILE, 'utf8');
      const data = JSON.parse(raw);
      for (const b of data) {
        const bucket = new CalibrationBucket(b.taskType, b.model);
        bucket.total = b.total;
        bucket.correct = b.correct;
        bucket.sumRaw = b.sumRaw;
        bucket.sumCorrect = b.sumCorrect;
        this.buckets.set(`${b.taskType}|${b.model}`, bucket);
      }
    } catch { /* no calibration data yet */ }
  }

  async flush() {
    try {
      await mkdir(DATA_DIR, { recursive: true });
      const data = [...this.buckets.values()].map((b) => b.toJSON());
      await writeFile(CALIBRATION_FILE, JSON.stringify(data, null, 2));
    } catch { /* best-effort persist */ }
  }

  key(taskType, model) { return `${taskType}|${model}`; }

  getBucket(taskType, model) {
    const k = this.key(taskType, model);
    if (!this.buckets.has(k)) {
      this.buckets.set(k, new CalibrationBucket(taskType, model));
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

  // Label a calibrated confidence as high/medium/low.
  label(calibrated) {
    const bucket = new CalibrationBucket('temp', 'temp');
    return bucket.label(calibrated);
  }

  // Summary for dashboard.
  summary() {
    return [...this.buckets.values()].map((b) => b.toJSON());
  }
}

export function makeConfidenceCalibration(store) {
  return new ConfidenceCalibration(store);
}
