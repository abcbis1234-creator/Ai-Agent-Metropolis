import { randomInt, randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseExactJson } from '../evaluation/ground-truth.mjs';

export const CURRICULUM_VERSION = 'python-fundamentals@1.0.0';
export const GRADER_VERSION = 'academy-python-fundamentals/1.0.0';
export const TOPICS = Object.freeze([
  { id: 'python-variables', title: 'Variables and arithmetic', goal: 'Trace assignments and integer operators, including floor division and remainder.',
    lesson: 'Python evaluates the right-hand side before assigning a value. Multiplication precedes addition; // rounds toward negative infinity, and a == (a // b) * b + a % b.',
    hint: 'Write down each new value. For //, round downward rather than toward zero.' },
  { id: 'python-conditions', title: 'Conditions and booleans', goal: 'Choose the branch selected by comparisons and Boolean operators.',
    lesson: 'An if/elif/else chain executes only its first true branch. and requires both conditions; or requires at least one; not reverses truth.',
    hint: 'Compute each comparison separately, then combine the booleans before choosing the first matching branch.' },
  { id: 'python-loops', title: 'Loops and ranges', goal: 'Follow accumulator updates, exclusive range endpoints and continue.',
    lesson: 'range(start, stop, step) excludes stop. A negative step counts downward; continue skips the rest of the current iteration.',
    hint: 'List the actual range values first. Record the accumulator only after each executed update.' },
  { id: 'python-functions', title: 'Functions and return values', goal: 'Evaluate calls, default arguments, return values and nested calls.',
    lesson: 'Each call has its own local parameters. A default is used only when the argument is omitted. return ends that call and supplies its result.',
    hint: 'Trace each call separately, with the supplied or default argument. Evaluate the inner call first.' },
  { id: 'python-collections', title: 'Lists and aliases', goal: 'Track list mutation, slicing, copies and shared references.',
    lesson: 'Assignment can give two names to the same list. A full slice creates a new list; append mutates a list. Indices start at zero.',
    hint: 'Draw the list objects, not just the variable names. Which names still refer to the same list?' },
  { id: 'python-debugging', title: 'Debugging range boundaries', goal: 'Repair an off-by-one range and predict the corrected result.',
    lesson: 'To include a final integer in a unit-step range, use a stop one step beyond it. Positive and negative steps require opposite stop adjustments.',
    hint: 'Check the direction of the step and the exclusive stop. Which stop includes exactly the desired final integer?' },
].map(Object.freeze));
export const topicFor = id => TOPICS.find(topic => topic.id === id);

function range(start, stop, step) {
  const values = [];
  for (let i = start; step > 0 ? i < stop : i > stop; i += step) values.push(i);
  return values;
}

// Only fixed, repository-authored templates are displayed. No submitted code
// is ever evaluated. Integers remain small enough for exact JS arithmetic.
export function exercise(topicId, data) {
  const { base, offset, variant, transfer } = data;
  const parity = variant % 2;
  switch (topicId) {
    case 'python-variables': {
      const a = parity ? -base : base;
      const b = transfer && variant >= 2 ? -offset : offset;
      return {
        code: `a = ${a}\nb = ${b}\nq = a // b\nr = a % b\nx = q ${transfer ? '- 2 * r' : '+ r'}`,
        keys: ['q', 'r', 'x'],
      };
    }
    case 'python-conditions':
      return {
        code: `score = ${base + (variant - 1) * offset}\nlimit = ${base}\nbonus = ${offset}\nif score >= limit${transfer ? ' and not (bonus % 2 == 0)' : ''}:\n    result = "high"\nelif score == limit - bonus:\n    result = "near"\nelse:\n    result = "other"\nqualified = score >= limit`,
        keys: ['result', 'qualified'],
      };
    case 'python-loops': {
      const start = transfer && parity ? offset + 5 : offset;
      const stop = transfer && parity ? offset - 1 : offset + (transfer ? 6 : 4);
      const step = transfer && parity ? -1 : 1;
      return {
        code: `total = ${base}\nvisited = []\nfor i in range(${start}, ${stop}, ${step}):\n${transfer ? '    if i % 2 == 0:\n        continue\n' : ''}    total += i\n    visited.append(i)`,
        keys: ['total', 'visited'],
      };
    }
    case 'python-functions':
      return {
        code: `def adjust(n, delta=${offset}):\n    if n % 2 == 0:\n        return n + delta\n    return n - delta\n\nfirst = adjust(${base + parity})\nsecond = adjust(${transfer ? 'first' : base + parity}, ${offset + 2})`,
        keys: ['first', 'second'],
      };
    case 'python-collections':
      return {
        code: `a = [${base}, ${base + offset}, ${base + 2 * offset}]\nb = ${transfer && parity ? 'a[:]' : 'a'}\nb.append(${base + 3 * offset})\na[${variant % 3}] = ${base - offset}\nsubset = b[${transfer ? '1:-1' : ':2'}]`,
        keys: ['a', 'b', 'subset'],
      };
    case 'python-debugging': {
      const step = transfer && parity ? -1 : 1;
      const end = base + step * offset;
      return {
        code: `# Goal: visit every integer from ${base} through ${end}, inclusive.\n# Change ONLY the stop argument; keep start and step.\ntotal = 0\nfor i in range(${base}, ${end}, ${step}):\n    total += i`,
        keys: ['stop', 'total'],
      };
    }
    default: throw new TypeError('unknown Python topic');
  }
}

export function expectedAnswer({ topicId, data }) {
  const { base, offset, variant, transfer } = data;
  const parity = variant % 2;
  switch (topicId) {
    case 'python-variables': {
      const a = parity ? -base : base, b = transfer && variant >= 2 ? -offset : offset;
      const q = Math.floor(a / b), r = a - q * b;
      return { q, r, x: transfer ? q - 2 * r : q + r };
    }
    case 'python-conditions': {
      const score = base + (variant - 1) * offset;
      const qualified = score >= base;
      return { qualified, result: qualified && (!transfer || offset % 2 !== 0) ? 'high' : score === base - offset ? 'near' : 'other' };
    }
    case 'python-loops': {
      const down = transfer && parity;
      const visited = range(down ? offset + 5 : offset, down ? offset - 1 : offset + (transfer ? 6 : 4), down ? -1 : 1)
        .filter(i => !transfer || i % 2 !== 0);
      return { total: visited.reduce((sum, i) => sum + i, base), visited };
    }
    case 'python-functions': {
      const adjust = (n, delta) => n % 2 === 0 ? n + delta : n - delta;
      const first = adjust(base + parity, offset);
      return { first, second: adjust(transfer ? first : base + parity, offset + 2) };
    }
    case 'python-collections': {
      const a = [base, base + offset, base + 2 * offset];
      const b = transfer && parity ? [...a] : a;
      b.push(base + 3 * offset);
      a[variant % 3] = base - offset;
      return { a, b, subset: transfer ? b.slice(1, -1) : b.slice(0, 2) };
    }
    case 'python-debugging': {
      const step = transfer && parity ? -1 : 1;
      return { stop: base + step * (offset + 1), total: (offset + 1) * base + step * offset * (offset + 1) / 2 };
    }
    default: throw new TypeError('unknown Python topic');
  }
}

export function makeQuestion(topicId, phase, sequence) {
  const topic = topicFor(topicId);
  if (!topic || !['diagnostic', 'practice', 'transfer'].includes(phase)
      || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 10000) throw new TypeError('invalid exercise request');
  // Disjoint numeric bands make consecutive prompts distinct even if the
  // random variant repeats. Transfer introduces an additional concept.
  const data = { base: sequence * 100 + randomInt(10, 40), offset: randomInt(2, 9), variant: randomInt(4), transfer: phase === 'transfer' };
  const { code, keys } = exercise(topicId, data);
  const prompt = 'Python 3 exercise.\n\n' + code + '\n\n'
    + (topicId === 'python-debugging' ? 'Return the corrected integer stop and the total AFTER that correction.' : 'Return the final values of the specified variables; use JSON booleans for Python booleans.')
    + '\nRespond with exactly one JSON object with these keys: ' + keys.join(', ') + '.'
    + (phase === 'practice' ? '\nGuiding question: ' + topic.hint : '');
  return { id: randomUUID(), topicId, phase, sequence, data, prompt, promptHash: createHash('sha256').update(prompt).digest('hex') };
}

export function gradeQuestion(question, answer) {
  let parsed;
  try { parsed = parseExactJson(answer); }
  catch { return { pass: false, reason: 'invalid_exact_json' }; }
  const pass = isDeepStrictEqual(parsed, expectedAnswer(question));
  return { pass, reason: pass ? 'exact_match' : 'incorrect_answer' };
}
