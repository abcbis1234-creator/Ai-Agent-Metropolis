import { createHash } from 'node:crypto';
import { checkContent, CONTEXTS } from '../security.mjs';
import { assertTrainingAllowed } from '../training/license-ledger.mjs';

export const TEACHER_COUNCIL_VERSION = 'teacher-council/0.1.0';
export const DEFAULT_MAX_TEACHERS = 8;
export const DEFAULT_MAX_OUTPUT_CHARS = 20_000;

const ID_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const DATA_CLASSES = new Set(['public', 'synthetic', 'approved-private']);
const RIGHTS = new Set(['approved', 'not-established', 'prohibited']);
const ACCESS_MODES = new Set(['api', 'local']);

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function sha256(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(stable(value)), 'utf8');
  return createHash('sha256').update(bytes).digest('hex');
}

function text(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${field} must be a non-empty string no longer than ${max} characters`);
  }
  return value.trim();
}

function id(value, field) {
  const result = text(value, field, 128);
  if (!ID_RE.test(result)) throw new TypeError(`${field} must use lowercase identifier syntax`);
  return result;
}

function url(value, field, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new TypeError(`${field} is required`);
    return null;
  }
  const result = text(value, field, 2_000);
  let parsed;
  try { parsed = new URL(result); } catch { throw new TypeError(`${field} must be a valid URL`); }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new TypeError(`${field} must use http(s)`);
  return result;
}

function finiteScore(value) {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new TypeError('verification.score must be between 0 and 1');
  }
  return value;
}

export function validateTeacher(teacher) {
  if (!teacher || typeof teacher !== 'object' || Array.isArray(teacher)) throw new TypeError('teacher is required');
  const result = {
    id: id(teacher.id, 'teacher.id'),
    provider: text(teacher.provider, 'teacher.provider', 120),
    model: text(teacher.model, 'teacher.model', 240),
    accessMode: teacher.accessMode ?? 'api',
    rights: teacher.rights ?? 'not-established',
    dataPolicy: text(teacher.dataPolicy ?? 'unknown', 'teacher.dataPolicy', 160),
    termsUrl: url(teacher.termsUrl, 'teacher.termsUrl'),
    licenseUrl: url(teacher.licenseUrl, 'teacher.licenseUrl'),
    licenseReceipt: teacher.licenseReceipt ?? null,
    reviewedAt: text(teacher.reviewedAt, 'teacher.reviewedAt', 80),
  };
  if (!ACCESS_MODES.has(result.accessMode)) throw new TypeError('teacher.accessMode is invalid');
  if (!RIGHTS.has(result.rights)) throw new TypeError('teacher.rights is invalid');
  if (result.rights === 'approved') {
    if (!result.licenseUrl && !result.termsUrl) throw new Error('approved teacher requires a licenseUrl or termsUrl');
    result.licenseReceipt = assertTrainingAllowed(result.licenseReceipt, {
      provider: result.provider,
      model: result.model,
    });
  }
  return result;
}

function validateResponse(response, teacherById) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) throw new TypeError('teacher response is required');
  const teacherId = id(response.teacherId, 'response.teacherId');
  const teacher = teacherById.get(teacherId);
  if (!teacher) throw new Error(`response references unknown teacher: ${teacherId}`);
  const output = text(response.output, 'response.output', DEFAULT_MAX_OUTPUT_CHARS);
  const scan = checkContent(output, { context: CONTEXTS.DOCUMENT, maxLength: DEFAULT_MAX_OUTPUT_CHARS });
  if (!scan.ok) throw new Error(`teacher output rejected by content security: ${scan.findings.map((finding) => finding.id).join(', ')}`);
  return {
    teacherId,
    output,
    outputHash: sha256(output),
    responseId: response.responseId ? text(response.responseId, 'response.responseId', 160) : null,
    usage: response.usage && typeof response.usage === 'object' ? {
      inputTokens: Number.isSafeInteger(response.usage.inputTokens) ? response.usage.inputTokens : null,
      outputTokens: Number.isSafeInteger(response.usage.outputTokens) ? response.usage.outputTokens : null,
      estimatedCostUsd: typeof response.usage.estimatedCostUsd === 'number' && Number.isFinite(response.usage.estimatedCostUsd)
        ? Math.max(0, response.usage.estimatedCostUsd) : null,
    } : null,
  };
}

function validateVerification(verification) {
  if (!verification || typeof verification !== 'object' || Array.isArray(verification)) {
    throw new TypeError('independent verification is required');
  }
  if (verification.status !== 'passed') throw new Error('teacher lesson requires passed independent verification');
  const method = text(verification.method, 'verification.method', 240);
  const verifierVersion = text(verification.verifierVersion, 'verification.verifierVersion', 120);
  if (verification.independent !== true) throw new Error('verification must be independent');
  if (!Array.isArray(verification.checks) || verification.checks.length === 0 || verification.checks.length > 32) {
    throw new TypeError('verification.checks must be a bounded non-empty array');
  }
  const checks = verification.checks.map((check) => text(check, 'verification.checks[]', 160));
  if (new Set(checks).size !== checks.length) throw new Error('verification.checks must not contain duplicates');
  return { status: 'passed', method, verifierVersion, independent: true, checks, score: finiteScore(verification.score) };
}

/**
 * Curate a single training lesson without calling a model or writing files.
 * The returned example is eligible for a later trainer only when every gate passes.
 * `candidate.output` is the verified target; teacher responses are supporting evidence.
 */
export function curateTeacherLesson({
  lessonId,
  task,
  dataClass = 'synthetic',
  createdAt,
  teachers,
  responses,
  candidate,
  verification,
  policy = {},
}) {
  const normalizedLessonId = id(lessonId, 'lessonId');
  const normalizedTask = text(task, 'task', 20_000);
  if (!DATA_CLASSES.has(dataClass)) throw new TypeError('dataClass is invalid');
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) throw new TypeError('createdAt must be a Unix timestamp');
  if (!Array.isArray(teachers) || teachers.length === 0 || teachers.length > (policy.maxTeachers ?? DEFAULT_MAX_TEACHERS)) {
    throw new TypeError('teachers must be a bounded non-empty array');
  }
  const normalizedTeachers = teachers.map(validateTeacher);
  const teacherIds = new Set(normalizedTeachers.map((teacher) => teacher.id));
  if (teacherIds.size !== normalizedTeachers.length) throw new Error('teacher IDs must be unique');
  const teacherById = new Map(normalizedTeachers.map((teacher) => [teacher.id, teacher]));
  const normalizedResponses = (responses ?? []).map((response) => validateResponse(response, teacherById));
  if (normalizedResponses.length !== normalizedTeachers.length) throw new Error('one response is required from every teacher');
  if (new Set(normalizedResponses.map((response) => response.teacherId)).size !== normalizedResponses.length) {
    throw new Error('teacher responses must be unique');
  }
  if (normalizedTeachers.length < (policy.minTeachers ?? 2)) throw new Error('teacher council requires at least two distinct teachers');
  if (normalizedTeachers.some((teacher) => teacher.rights !== 'approved')) {
    throw new Error('every teacher must have explicitly approved training rights');
  }
  if (dataClass === 'approved-private' && policy.allowApprovedPrivate !== true) {
    throw new Error('approved-private data requires an explicit policy opt-in');
  }
  if (dataClass === 'approved-private' && normalizedTeachers.some((teacher) => teacher.dataPolicy !== 'approved-private')) {
    throw new Error('every teacher must approve approved-private data');
  }

  const normalizedCandidate = candidate && typeof candidate === 'object' ? candidate : null;
  if (!normalizedCandidate) throw new TypeError('verified candidate is required');
  const candidateOutput = text(normalizedCandidate.output, 'candidate.output', DEFAULT_MAX_OUTPUT_CHARS);
  const candidateScan = checkContent(candidateOutput, { context: CONTEXTS.DOCUMENT, maxLength: DEFAULT_MAX_OUTPUT_CHARS });
  if (!candidateScan.ok) throw new Error(`candidate output rejected by content security: ${candidateScan.findings.map((finding) => finding.id).join(', ')}`);
  const candidateSource = text(normalizedCandidate.source, 'candidate.source', 120);
  const normalizedVerification = validateVerification(verification);

  const teacherDigests = normalizedResponses.map((response) => ({
    teacherId: response.teacherId,
    provider: teacherById.get(response.teacherId).provider,
    model: teacherById.get(response.teacherId).model,
    outputHash: response.outputHash,
    responseId: response.responseId,
    usage: response.usage,
  }));
  const uniqueOutputs = new Set(normalizedResponses.map((response) => response.outputHash)).size;
  const record = {
    schema: TEACHER_COUNCIL_VERSION,
    lessonId: normalizedLessonId,
    task: normalizedTask,
    dataClass,
    createdAt,
    council: {
      teacherCount: normalizedTeachers.length,
      uniqueOutputCount: uniqueOutputs,
      unanimous: uniqueOutputs === 1,
      teachers: normalizedTeachers,
      responses: teacherDigests,
    },
    candidate: {
      source: candidateSource,
      output: candidateOutput,
      outputHash: sha256(candidateOutput),
    },
    verification: normalizedVerification,
    trainingEligibility: 'eligible',
  };
  return {
    ...record,
    lessonHash: sha256(record),
    trainingExample: {
      input: normalizedTask,
      output: candidateOutput,
      dataClass,
      lessonHash: sha256(record),
      sourceTeacherIds: normalizedTeachers.map((teacher) => teacher.id),
      verification: normalizedVerification,
    },
  };
}
