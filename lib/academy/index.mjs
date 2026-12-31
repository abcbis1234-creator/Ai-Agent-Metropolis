import { createHash } from 'node:crypto';
import { DEFAULT_CURRICULUM, curriculumFor, curriculumForTopic, curriculumSummaries } from './curricula.mjs';

import { defaultProvider, managedCandidates, chatStreamWithFallback } from '../llm.mjs';

const MAX_ATTEMPTS = 10000;
const MAX_HISTORY = 24;
const digest = value => createHash('sha256').update(value).digest('hex');

function fault(status, message) {
  return Object.assign(new Error(message), { status });
}

function fresh(owner, citizenId, topicId, track, curriculumVersion) {
  return {
    owner, citizenId, topicId, ...(track === 'model' ? { track, issued: 0, modelAttempt: null } : {}), curriculumVersion,
    phase: 'diagnostic', level: 0, attempts: 0, correct: 0,
    transferStreak: 0, pending: null, history: [],
  };
}

function publicState(state) {
  return {
    topicId: state.topicId, track: state.track ?? 'manual',
    ...(state.track === 'model' ? { issued: state.issued, modelAttempt: structuredClone(state.modelAttempt) } : {}),
    curriculumVersion: state.curriculumVersion,
    phase: state.phase, practiceLevel: state.level, attempts: state.attempts,
    correct: state.correct, transferStreak: state.transferStreak,
    certification: 'not_assessed',
    question: state.pending ? {
      id: state.pending.id, phase: state.pending.phase,
      prompt: state.pending.prompt, promptHash: state.pending.promptHash,
    } : null,
    history: structuredClone(state.history),
  };
}

export class Academy {
  constructor(store) {
    this.store = store;
    this.queue = Promise.resolve();
    this.storageUncertain = false;
    this.activeModels = new Set();
  }

  // State is instance-local and serialized on the same Store. No distributed
  // lock or multi-process database writer is implied.
  run(fn) {
    const op = this.queue.then(async () => {
      if (this.storageUncertain) throw fault(503, 'Academy storage requires reconciliation before further practice');
      return fn();
    });
    this.queue = op.catch(() => {});
    return op;
  }

  owned(owner, citizenId) {
    if (typeof owner !== 'string' || !owner.trim() || owner.length > 128) throw fault(422, 'Invalid owner');
    const citizen = this.store.getCitizen(citizenId);
    if (!citizen || citizen.owner !== owner) throw fault(404, 'Citizen not found');
  }

  state(owner, citizenId, topicId, track = 'manual') {
    this.owned(owner, citizenId);
    if (!['manual', 'model'].includes(track)) throw fault(422, 'Invalid practice track');
    const curriculum = curriculumForTopic(topicId);
    if (!curriculum) throw fault(404, 'Unknown curriculum topic');
    const state = this.store.getAcademyProgress(citizenId, topicId, track);
    if (state && state.owner !== owner) throw fault(404, 'Practice record not found');
    if (!state || state.curriculumVersion !== curriculum.module.CURRICULUM_VERSION) return fresh(owner, citizenId, topicId, track, curriculum.module.CURRICULUM_VERSION);
    return state;
  }

  async persist(state) {
    try { await this.store.writeAcademyProgress(state); }
    catch {
      // A failed persistence acknowledgement is not proof of no write.
      // Refuse to report success or advance this instance until reviewed.
      this.storageUncertain = true;
      throw fault(503, 'Academy storage acknowledgement failed; reconcile saved state before restarting practice');
    }
  }

  overview(owner, citizenId, track = 'manual', curriculumId = DEFAULT_CURRICULUM) {
    return this.run(() => {
      this.owned(owner, citizenId);
      const curriculum = curriculumFor(curriculumId);
      if (!curriculum) throw fault(404, 'Unknown curriculum');
      const { CURRICULUM_VERSION, GRADER_VERSION, TOPICS } = curriculum.module;
      return {
        curriculumId, curricula: curriculumSummaries(),
        curriculumVersion: CURRICULUM_VERSION,
        graderVersion: GRADER_VERSION,
        certification: 'not_assessed', track,
        topics: TOPICS.map(({ id, title, goal, lesson, submissionFormat }) => ({ id, title, goal, ...(lesson ? { lesson } : {}), ...(submissionFormat ? { submissionFormat } : {}), ...publicState(this.state(owner, citizenId, id, track)) })),
      };
    });
  }

  start(owner, citizenId, topicId, track = 'manual') {
    return this.run(async () => {
      const state = this.state(owner, citizenId, topicId, track);
      if (state.pending || state.phase === 'practice_complete' || state.phase === 'attempt_limit') return publicState(state);
      if (track === 'model' && state.issued >= MAX_ATTEMPTS) {
        state.phase = 'attempt_limit';
      } else {
        const sequence = track === 'model' ? ++state.issued : state.attempts + 1;
        state.pending = curriculumForTopic(topicId).module.makeQuestion(topicId, state.phase, sequence);
        if (track === 'model') state.modelAttempt = null;
      }
      await this.persist(state);
      return publicState(state);
    });
  }

  submit(owner, citizenId, topicId, questionId, answer) {
    return this.run(async () => {
      const state = this.state(owner, citizenId, topicId);
      if (typeof questionId !== 'string' || questionId.length > 64
          || typeof answer !== 'string' || !answer.trim() || Buffer.byteLength(answer) > 4096) {
        throw fault(422, 'Provide a questionId and a non-empty JSON answer string of at most 4096 bytes');
      }
      const answerHash = digest(answer);
      const previous = state.history.find(record => record.questionId === questionId);
      if (previous) {
        if (previous.answerHash !== answerHash) throw fault(409, 'Question already answered; start a fresh exercise');
        return { result: structuredClone(previous), progress: publicState(state), replay: true };
      }
      const question = state.pending;
      if (!question || question.id !== questionId) throw fault(409, 'Question is missing or stale; start or resume the active exercise');
      return this.grade(state, question, answer);
    });
  }

  async grade(state, question, answer, provenance) {
    const { topicId } = state;
    const questionId = question.id;
    const answerHash = digest(answer);
    const { gradeQuestion, GRADER_VERSION, topicFor, feedback } = curriculumForTopic(topicId).module;
    const verdict = gradeQuestion(question, answer);
    state.attempts++;
    if (verdict.pass) state.correct++;
    if (!verdict.pass) {
      state.phase = 'practice';
      state.level = 1;
      state.transferStreak = 0;
    } else if (question.phase === 'transfer') {
      state.transferStreak++;
      state.level = state.transferStreak >= 2 ? 5 : 4;
      state.phase = state.level === 5 ? 'practice_complete' : 'transfer';
    } else {
      state.level = question.phase === 'practice' ? 2 : 3;
      state.phase = 'transfer';
      state.transferStreak = 0;
    }
    if (state.attempts >= MAX_ATTEMPTS && state.phase !== 'practice_complete') state.phase = 'attempt_limit';

    const result = {
      questionId, promptHash: question.promptHash, answerHash,
      phase: question.phase, ...verdict, graderVersion: GRADER_VERSION,
      levelAfter: state.level, timestamp: Date.now(),
      ...(provenance ? { provenance } : {}),
      feedback: feedback ? feedback(verdict, state.level, topicId) : verdict.pass
        ? (state.level === 5 ? 'Two consecutive fresh transfer exercises passed. Practice complete, not certified.' : 'Exact answer matched. Next exercise uses a new input.')
        : (verdict.reason === 'invalid_exact_json' ? 'Use exactly the JSON shape requested. ' : 'The answer does not match the computed result. ') + topicFor(topicId).hint,
    };
    state.pending = null;
    if (state.track === 'model') state.modelAttempt = null;
    state.history = [...state.history, result].slice(-MAX_HISTORY);
    await this.persist(state);
    return { result: structuredClone(result), progress: publicState(state), replay: false };
  }

  // Reserve the exact question durably before any external request. The
  // serialized queue is released during network I/O; manual practice stays usable.
  async attemptModel(owner, citizenId, topicId, questionId, { signal, allowed = () => true } = {}) {
    const reservation = await this.run(async () => {
      const state = this.state(owner, citizenId, topicId, 'model');
      if (typeof questionId !== 'string' || questionId.length > 64) throw fault(422, 'Invalid question ID');
      const previous = state.history.find(record => record.questionId === questionId);
      if (previous) return { replay: true, result: previous, progress: publicState(state) };
      if (state.pending?.id !== questionId) throw fault(409, 'Start or resume the active model exercise');
      if (state.modelAttempt) throw fault(409, 'Question already reserved; refresh or discard if no longer running');
      if (signal?.aborted || !allowed()) throw fault(503, 'Model practice is unavailable');
      if (this.activeModels.size >= 2) throw fault(429, 'Model practice concurrency limit reached');
      const providers = defaultProvider('coding') === 'mock' ? [] : managedCandidates('coding', { tokens: 1024 });
      if (!providers.length) throw fault(503, 'No admitted hosted route is available; no answer was requested');
      state.modelAttempt = { status: 'in_flight', startedAt: Date.now() };
      await this.persist(state);
      this.activeModels.add(questionId);
      return { question: state.pending, providers };
    });
    if (reservation.replay) return reservation;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let answer = '', terminal = null, failure = null;
    const trace = [];
    try {
      if (!allowed()) throw new DOMException('aborted', 'AbortError');
      for await (const chunk of chatStreamWithFallback({
        providers: reservation.providers, category: 'coding', maxTokens: 512,
        signal: combined,
        system: 'You are practicing the specified programming concept. Answer the synthetic exercise with only the requested JSON object. No tools.',
        messages: [{ role: 'user', content: reservation.question.prompt }],
        onRoute: event => { if (trace.length < 12) trace.push(event); },
      })) {
        if (chunk.done) { terminal = chunk; continue; }
        if (typeof chunk.delta !== 'string') continue;
        answer += chunk.delta;
        if (Buffer.byteLength(answer) > 4096) { failure = 'output_limit'; controller.abort(); break; }
      }
      if (!failure && (combined.aborted || !allowed())) failure = 'cancelled';
      if (!failure && (!terminal || terminal.simulated || terminal.finishReason !== 'stop' || !answer.trim())) {
        failure = 'incomplete_or_unconfirmed_output';
      }
    } catch (error) {
      failure = combined.aborted || error.name === 'AbortError' ? 'cancelled'
        : error.code === 'PARTIAL_PROVIDER_OUTPUT' ? 'partial_output' : 'provider_unavailable';
    } finally { clearTimeout(timeout); }
    try {
      return await this.run(async () => {
        const state = this.state(owner, citizenId, topicId, 'model');
        if (state.pending?.id !== questionId || state.modelAttempt?.status !== 'in_flight') throw fault(409, 'Model reservation no longer active');
        if (combined.aborted || !allowed()) failure ??= 'cancelled';
        if (failure) {
          state.modelAttempt = { ...state.modelAttempt, status: 'failed', reason: failure, trace, finishedAt: Date.now() };
          await this.persist(state);
          return { result: null, progress: publicState(state), replay: false };
        }
        return this.grade(state, state.pending, answer, {
          source: 'managed_hosted_response', provider: terminal.provider, model: terminal.model,
          modelIdentity: 'requested_not_attested', trace,
        });
      });
    } finally { this.activeModels.delete(questionId); }
  }

  // A crash may leave an uncertain reservation. Never automatically replay it.
  // Discarding does not grade the question or alter the practice level.
  discardModel(owner, citizenId, topicId, questionId) {
    return this.run(async () => {
      const state = this.state(owner, citizenId, topicId, 'model');
      if (state.pending?.id !== questionId || typeof questionId !== 'string') throw fault(409, 'No matching active model question');
      if (this.activeModels.has(questionId)) throw fault(409, 'Model attempt is still running');
      state.pending = null;
      state.modelAttempt = null;
      if (state.issued >= MAX_ATTEMPTS) state.phase = 'attempt_limit';
      await this.persist(state);
      return publicState(state);
    });
  }
}
