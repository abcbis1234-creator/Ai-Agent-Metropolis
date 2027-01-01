// Versioned synthetic tasks; inputs and oracles are generated locally from a
// private experiment seed. No provider, network, tools or learner code execution.
import { createHmac } from 'node:crypto';

export const CATEGORIES = Object.freeze(['arithmetic', 'logic', 'data', 'planning', 'code-trace', 'source-evidence']);
const RULES = Object.freeze({
  arithmetic: 'Start with opening. Apply each signed change in order. Include the opening value when finding minimum and maximum. Return final, minimum, maximum (integers).',
  logic: 'Each before pair [a,b] means a must precede b. All items occur exactly once and the ordering is unique. Return order, an array of item IDs from first to last.',
  data: 'For each group, include only records whose active is true and amount is at least minimum (inclusive). Return rows, an array sorted by group ID, with group, count, total. Include all groups, even if count and total are zero.',
  planning: 'Tasks start as soon as every dependency finishes; unlimited parallel workers, start time 0, no extra delay. Return schedule sorted by task ID, each row with id, start, finish, and makespan (the largest finish).',
  'code-trace': 'Trace the pseudocode: acc = initial; for v in values: if v is divisible by divisor, acc = acc + v; otherwise acc = acc - offset. After each iteration append acc to history. Return final and history (one integer per iteration, not including initial).',
  'source-evidence': 'This is a fictional local evidence table, not a web research task. Eligible rows must have verified=true, scope equal to targetScope, observedDay <= asOf <= validThrough (both inclusive). Select greatest observedDay among eligible rows; break ties by smallest ID. Return id and value, both null if none eligible.',
});

function rng(seed, label) {
  let counter = 0;
  const word = () => createHmac('sha256', Buffer.from(seed, 'hex')).update(label + ':' + counter++).digest().readUInt32BE();
  return (lo, hi) => {
    const width = hi - lo + 1, limit = 2 ** 32 - (2 ** 32 % width);
    let x; do { x = word(); } while (x >= limit);
    return lo + x % width;
  };
}
function shuffled(values, rand) {
  const a = [...values];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(0, i); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const orderById = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function generate(category, r, index) {
  if (category === 'arithmetic') {
    const opening = r(-300, 500);
    const changes = Array.from({ length: 10 }, () => r(-180, 160));
    // Deliberate edge families, interleaved with general mixed signs.
    if (index % 4 === 1) return { opening, changes: changes.map(Math.abs) };
    if (index % 4 === 2) return { opening, changes: changes.map(v => -Math.abs(v)) };
    if (index % 4 === 3) changes[0] = 0;
    return { opening, changes };
  }
  if (category === 'logic') {
    const base = r(1000, 900000);
    const sequence = shuffled(Array.from({ length: 6 }, (_, j) => 'P' + (base + j)), r);
    const before = sequence.slice(1).map((id, i) => [sequence[i], id]);
    before.push([sequence[0], sequence[3]], [sequence[2], sequence[5]]);
    return { items: shuffled(sequence, r), before: shuffled(before, r) };
  }
  if (category === 'data') {
    const groups = ['A', 'B', 'C'], minimum = r(0, 80);
    const records = Array.from({ length: 12 }, () => ({ group: groups[r(0, 2)], active: r(0, 3) !== 0, amount: r(-25, 110) }));
    records.push({ group: 'A', active: true, amount: minimum }, { group: 'A', active: false, amount: minimum });
    if (index % 4 === 1) for (const row of records) if (row.group === 'C') row.active = false;
    if (index % 4 === 2) for (const row of records) row.active = false;
    return { groups: shuffled(groups, r), minimum, records: shuffled(records, r) };
  }
  if (category === 'planning') {
    // Acyclic by construction, with branch/join, independent work, and chain
    // families. Input array and IDs do not reveal topological order.
    const ids = shuffled(['A','B','C','D','E','F'], r);
    const patterns = [[[], [], [0], [1], [2,3], [4]], [[], [0], [0], [1,2], [], [3,4]], [[], [0], [1], [2], [3], [4]], [[], [], [], [0,1], [1,2], [3,4]]];
    const tasks = patterns[index % patterns.length].map((deps, i) => ({ id: ids[i], duration: r(1, 15), dependsOn: shuffled(deps.map(d => ids[d]), r) }));
    return { tasks: shuffled(tasks, r) };
  }
  if (category === 'code-trace') {
    const divisor = r(2, 6), offset = r(1, 9), initial = r(-35, 40);
    const values = Array.from({ length: 9 }, () => r(-30, 30));
    values[0] = -divisor; values[1] = 0; values[2] = divisor + 1;
    if (index % 4 === 1) for (let i = 0; i < values.length; i++) values[i] *= divisor;
    if (index % 4 === 2) for (let i = 0; i < values.length; i++) values[i] = Math.abs(values[i]) * divisor + 1;
    return { initial, values: shuffled(values, r), divisor, offset };
  }
  if (category === 'source-evidence') {
    const asOf = r(200, 1500), targetScope = 'north';
    const rows = [
      { id: 'A', scope: 'north', verified: true, observedDay: asOf - 4, validThrough: asOf, value: r(-200, 300) },
      { id: 'B', scope: 'north', verified: true, observedDay: asOf - 4, validThrough: asOf + 8, value: r(-200, 300) },
      { id: 'C', scope: 'north', verified: true, observedDay: asOf - 1, validThrough: asOf + 2, value: r(-200, 300) },
      { id: 'D', scope: 'south', verified: true, observedDay: asOf, validThrough: asOf + 10, value: r(-200, 300) },
      { id: 'E', scope: 'north', verified: false, observedDay: asOf, validThrough: asOf + 10, value: r(-200, 300) },
      { id: 'F', scope: 'north', verified: true, observedDay: asOf + 1, validThrough: asOf + 10, value: r(-200, 300) },
      { id: 'G', scope: 'north', verified: true, observedDay: asOf - 2, validThrough: asOf - 1, value: r(-200, 300) },
    ];
    if (index % 4 === 1) rows[2].verified = false; // tie at inclusive expiry
    if (index % 4 === 2) for (const row of rows) row.verified = false;
    if (index % 4 === 3) rows[2].observedDay = asOf; // inclusive observation
    return { asOf, targetScope, rows: shuffled(rows, r) };
  }
  throw Error('unknown_task_category');
}

// Expected outputs are computed from the actual presented input, not a
// stored solution or the known generator variant/seed. Trusted generator data
// is the only input to this oracle.
export function expectedTask(category, input) {
  if (category === 'arithmetic') {
    let final = input.opening, minimum = final, maximum = final;
    for (const value of input.changes) { final += value; minimum = Math.min(minimum, final); maximum = Math.max(maximum, final); }
    return { final, minimum, maximum };
  }
  if (category === 'logic') {
    const remaining = new Set(input.items), order = [];
    while (remaining.size) {
      const available = [...remaining].filter(id => !input.before.some(([a,b]) => b === id && remaining.has(a)));
      if (available.length !== 1) throw Error('logic_order_not_unique');
      order.push(available[0]); remaining.delete(available[0]);
    }
    return { order };
  }
  if (category === 'data') return { rows: [...input.groups].sort().map(group => {
    const chosen = input.records.filter(r => r.group === group && r.active && r.amount >= input.minimum);
    return { group, count: chosen.length, total: chosen.reduce((sum, r) => sum + r.amount, 0) };
  }) };
  if (category === 'planning') {
    const tasks = new Map(input.tasks.map(t => [t.id, t])), done = new Map();
    function end(id) {
      if (done.has(id)) return done.get(id).finish;
      const task = tasks.get(id);
      const start = Math.max(0, ...task.dependsOn.map(end));
      const finish = start + task.duration;
      done.set(id, { id, start, finish }); return finish;
    }
    for (const id of tasks.keys()) end(id);
    const schedule = [...done.values()].sort(orderById);
    return { schedule, makespan: Math.max(...schedule.map(t => t.finish)) };
  }
  if (category === 'code-trace') {
    let final = input.initial;
    const history = input.values.map(v => final += v % input.divisor === 0 ? v : -input.offset);
    return { final, history };
  }
  if (category === 'source-evidence') {
    const chosen = input.rows.filter(r => r.verified && r.scope === input.targetScope && r.observedDay <= input.asOf && input.asOf <= r.validThrough)
      .sort((a,b) => b.observedDay - a.observedDay || orderById(a,b))[0];
    return { id: chosen?.id ?? null, value: chosen?.value ?? null };
  }
  throw Error('unknown_task_category');
}

export function buildTasks(seed, count) {
  if (typeof seed !== 'string' || !/^[a-f0-9]{64}$/.test(seed) || ![4,8].includes(count)) throw Error('invalid_task_seed_or_count');
  const tasks = CATEGORIES.flatMap(category => Array.from({ length: count }, (_, index) => {
    const input = generate(category, rng(seed, category + ':' + index), index);
    const id = 'q-' + createHmac('sha256', Buffer.from(seed,'hex')).update('id:' + category + ':' + index).digest('hex').slice(0,24);
    const prompt = RULES[category] + '\nInput: ' + JSON.stringify(input) + '\nReturn exactly one JSON object with only the requested keys; no prose.';
    return { id, category, input, prompt, expected: expectedTask(category, input) };
  }));
  if (new Set(tasks.map(t => t.id)).size !== tasks.length || new Set(tasks.map(t => t.prompt)).size !== tasks.length) throw Error('duplicate_task');
  return tasks;
}
export function taskOrder(tasks, seed, round) {
  return shuffled(tasks, rng(seed, 'round-order:' + round));
}
