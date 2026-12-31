import { createHash } from 'node:crypto';
import { CURRICULUM_VERSION, GRADER_VERSION, TOPICS, topicFor, makeQuestion, gradeQuestion } from './binary-search.mjs';

const MAX_ATTEMPTS = 10000;
const MAX_HISTORY = 24;
const digest = value => createHash('sha256').update(value).digest('hex');

function fault(status, message) {
  return Object.assign(new Error(message), { status });
}

function fresh(owner, citizenId, topicId) {
  return {
    owner, citizenId, topicId, curriculumVersion: CURRICULUM_VERSION,
    phase: 'diagnostic', level: 0, attempts: 0, correct: 0,
    transferStreak: 0, pending: null, history: [],
  };
}

function publicState(state) {
  return {
    topicId: state.topicId, curriculumVersion: state.curriculumVersion,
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

  state(owner, citizenId, topicId) {
    this.owned(owner, citizenId);
    if (!topicFor(topicId)) throw fault(404, 'Unknown curriculum topic');
    const state = this.store.getAcademyProgress(citizenId, topicId);
    if (!state || state.curriculumVersion !== CURRICULUM_VERSION) return fresh(owner, citizenId, topicId);
    if (state.owner !== owner) throw fault(404, 'Practice record not found');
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

  overview(owner, citizenId) {
    return this.run(() => {
      this.owned(owner, citizenId);
      return {
        curriculumVersion: CURRICULUM_VERSION,
        graderVersion: GRADER_VERSION,
        certification: 'not_assessed',
        topics: TOPICS.map(({ id, title, goal }) => ({ id, title, goal, ...publicState(this.state(owner, citizenId, id)) })),
      };
    });
  }

  start(owner, citizenId, topicId) {
    return this.run(async () => {
      const state = this.state(owner, citizenId, topicId);
      if (state.pending || state.phase === 'practice_complete' || state.phase === 'attempt_limit') return publicState(state);
      state.pending = makeQuestion(topicId, state.phase, state.attempts + 1);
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
        feedback: verdict.pass
          ? (state.level === 5 ? 'Two consecutive fresh transfer exercises passed. Practice complete, not certified.' : 'Exact answer matched. Next exercise uses a new input.')
          : (verdict.reason === 'invalid_exact_json' ? 'Use exactly the JSON shape requested. ' : 'The answer does not match the computed result. ') + topicFor(topicId).hint,
      };
      state.pending = null;
      state.history = [...state.history, result].slice(-MAX_HISTORY);
      await this.persist(state);
      return { result: structuredClone(result), progress: publicState(state), replay: false };
    });
  }
}
