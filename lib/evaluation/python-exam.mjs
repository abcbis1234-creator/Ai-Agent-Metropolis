// Independent examiner templates and oracle. No dependency on Academy or
// evaluation of learner-supplied code. Four variants per topic; distinct
// random numeric inputs, with deliberate boundary cases.
import { randomInt } from 'node:crypto';

export const VERSION = 'python-fundamentals-exam/1.0.0';
export const TOPICS = Object.freeze(['py-arithmetic', 'py-branching', 'py-iteration', 'py-calls', 'py-lists', 'py-repair']);
export const CASES_PER_TOPIC = 4;
export function makeInput(_topic, i, band) {
  return { base: band + randomInt(1000), variant: i };
}

export function validateInput(_topic, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'base') || !Object.hasOwn(input, 'variant')
      || !Number.isSafeInteger(input.base) || input.base < 100000 || input.base > 81000000
      || !Number.isInteger(input.variant) || input.variant < 0 || input.variant > 3) throw Error('invalid Python exam input');
}
const divisor = v => [3, 5, -4, -7][v];

// Distinct from the practice questions: reassignment, chained comparisons,
// range with stride or empty input, keyword arguments, negative indexing,
// and correcting the start of a list traversal.
export function exercise(topic, { base, variant: v }) {
  switch (topic) {
    case 'py-arithmetic': {
      const n = v === 1 || v === 3 ? -base - 1 : base + 1;
      return { code: `n = ${n}\nd = ${divisor(v)}\noriginal = n\nn = (n // d) * 2\nremainder = original % d`, keys: ['n', 'remainder'] };
    }
    case 'py-branching':
      return { code: `x = ${base + [-1, 0, 3, 6][v]}\nlo = ${base}\nhi = ${base + 5}\ninside = lo <= x < hi\nif not inside:\n    label = "outside"\nelif x == lo:\n    label = "edge"\nelse:\n    label = "inside"`, keys: ['inside', 'label'] };
    case 'py-iteration': {
      const [start, stop, step] = [[0, 7, 2], [6, 0, -2], [0, 0, 1], [1, 7, 1]][v];
      return { code: `total = ${base}\ncount = 0\nfor i in range(${start}, ${stop}, ${step}):\n    if i == 3:\n        break\n    total -= i\n    count += 1`, keys: ['total', 'count'] };
    }
    case 'py-calls':
      return { code: `def combine(x, y=4, z=2):\n    return (x - y) * z\n\na = combine(${base}, z=${v + 1})\nb = combine(a, y=${v + 2}, z=1)`, keys: ['a', 'b'] };
    case 'py-lists':
      return { code: `items = [${base}, ${base + 1}, ${base + 2}, ${base + 3}]\nother = ${v % 2 ? 'items' : 'items[1:]'}\nremoved = other.pop(${v < 2 ? '-1' : '0'})\nitems[-1] += 5\nlast = items[-1]`, keys: ['items', 'other', 'removed', 'last'] };
    case 'py-repair':
      return { code: `# Goal: add ALL elements exactly once; change ONLY start.\nitems = [${base}, ${base + v + 1}, ${base - v - 1}]\ntotal = 0\nfor i in range(${v % 2 ? 2 : 1}, len(items)):\n    total += items[i]`, keys: ['start', 'total'] };
    default: throw Error('unknown Python exam topic');
  }
}

export function instruction(topic, input) {
  const { code, keys } = exercise(topic, input);
  return 'Python 3.\n\n' + code + '\n\n'
    + (topic === 'py-repair' ? 'Return the corrected nonnegative integer start and the total after the correction.' : 'Return the final values of the specified variables; use JSON booleans for Python booleans.')
    + '\nReturn exactly one JSON object with only these keys: ' + keys.join(', ') + '.';
}

export function expected(topic, { base, variant: v }) {
  switch (topic) {
    case 'py-arithmetic': {
      const a = v === 1 || v === 3 ? -base - 1 : base + 1;
      const b = divisor(v);
      // JS remainder truncates toward zero: adjust when its sign differs.
      const rem = a % b;
      const remainder = rem === 0 ? 0 : (rem < 0) !== (b < 0) ? rem + b : rem;
      return { n: 2 * ((a - remainder) / b), remainder };
    }
    case 'py-branching': return { inside: v === 1 || v === 2, label: ['outside', 'edge', 'inside', 'outside'][v] };
    case 'py-iteration': return { total: base - [12, 12, 0, 3][v], count: [4, 3, 0, 2][v] };
    case 'py-calls': {
      const a = (base - 4) * (v + 1);
      return { a, b: a - v - 2 };
    }
    case 'py-lists': {
      // Explicit result cases rather than replaying the practice mutation oracle.
      const cases = [
        { items: [base, base + 1, base + 2, base + 8], other: [base + 1, base + 2], removed: base + 3, last: base + 8 },
        { items: [base, base + 1, base + 7], other: [base, base + 1, base + 7], removed: base + 3, last: base + 7 },
        { items: [base, base + 1, base + 2, base + 8], other: [base + 2, base + 3], removed: base + 1, last: base + 8 },
        { items: [base + 1, base + 2, base + 8], other: [base + 1, base + 2, base + 8], removed: base, last: base + 8 },
      ];
      return cases[v];
    }
    case 'py-repair': return { start: 0, total: 3 * base };
    default: throw Error('unknown Python exam topic');
  }
}
