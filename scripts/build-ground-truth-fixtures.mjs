// Maintainer-only deterministic fixture builder. The committed data is the
// source of truth for evaluations; regenerate only as part of a reviewed suite
// revision. Expected values are computed independently of the exact grader.
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

export const SUITE_ID = 'metropolis-ground-truth';
export const SUITE_VERSION = '1.0.0';
const ROOT = fileURLToPath(new URL('../eval/ground-truth/v1/', import.meta.url));

function random(seed) {
  let state = seed >>> 0;
  return (min, max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return min + state % (max - min + 1);
  };
}
const json = (value) => JSON.stringify(value);

function arithmetic(i, rand) {
  const opening = rand(15, 140);
  const changes = Array.from({ length: 5 + i % 3 }, () => rand(-65, 75));
  const balances = [opening];
  for (const change of changes) balances.push(balances.at(-1) + change);
  return {
    question: `An inventory balance opens at ${opening} units. Apply these signed changes in order: ${json(changes)}. Include the opening balance when computing the minimum and maximum. Return an object with integer fields balance, minimum, maximum.`,
    expected: { balance: balances.at(-1), minimum: Math.min(...balances), maximum: Math.max(...balances) },
  };
}

function permutations(items) {
  if (!items.length) return [[]];
  return items.flatMap((item) => permutations(items.filter((other) => other !== item)).map((tail) => [item, ...tail]));
}
function logic(i, rand) {
  const groups = [
    ['Ari', 'Bo', 'Cleo', 'Dara'], ['Eli', 'Faye', 'Gus', 'Hana'],
    ['Ivo', 'Jia', 'Kian', 'Luz'], ['Mina', 'Niko', 'Ola', 'Paz'],
    ['Quin', 'Ria', 'Sami', 'Tao'], ['Uma', 'Vik', 'Wen', 'Xia'],
    ['Yara', 'Zev', 'Asha', 'Bryn'], ['Ciro', 'Demi', 'Ena', 'Finn'],
  ];
  const people = groups[i], all = permutations(people), target = all[rand(0, all.length - 1)];
  const [a, b, c, d] = target;
  const at = (p, person) => p.indexOf(person);
  const variants = [
    { text: `${a} is before ${c}; ${c} is before ${d}; ${a} and ${b} are adjacent; ${b} is after ${a}.`,
      constraints: [(p) => at(p, a) < at(p, c), (p) => at(p, c) < at(p, d), (p) => Math.abs(at(p, a) - at(p, b)) === 1, (p) => at(p, b) > at(p, a)] },
    { text: `${a} is immediately before ${b}; ${c} is not first; ${d} is after both ${b} and ${c}.`,
      constraints: [(p) => at(p, b) === at(p, a) + 1, (p) => at(p, c) !== 0, (p) => at(p, d) > at(p, b) && at(p, d) > at(p, c)] },
    { text: `${b} is second; ${a} is before ${b}; ${c} is before ${d}.`,
      constraints: [(p) => at(p, b) === 1, (p) => at(p, a) < at(p, b), (p) => at(p, c) < at(p, d)] },
    { text: `${a} is first; ${d} is after both ${b} and ${c}; ${b} is not adjacent to ${d}.`,
      constraints: [(p) => at(p, a) === 0, (p) => at(p, d) > at(p, b) && at(p, d) > at(p, c), (p) => Math.abs(at(p, b) - at(p, d)) !== 1] },
  ];
  const { text, constraints } = variants[i % variants.length];
  const solutions = all.filter((p) => constraints.every((accept) => accept(p)));
  if (solutions.length !== 1) throw Error('logic fixture is not uniquely solvable');
  return {
    question: `Four people occupy distinct positions 1 through 4: ${json(people)}. ${text} Return an object {"order":[...]} listing people from position 1 to 4.`,
    expected: { order: solutions[0] },
  };
}

function data(i, rand) {
  const teams = ['amber', 'cyan', 'violet'];
  const records = Array.from({ length: 7 + i % 3 }, (_, n) => ({
    team: teams[(n + i) % teams.length],
    status: n % 4 === i % 4 ? 'rejected' : 'accepted',
    units: rand(0, 9),
    unitCents: rand(1, 25) * 10,
  }));
  const rows = teams.flatMap((team) => {
    const accepted = records.filter((r) => r.team === team && r.status === 'accepted');
    return accepted.length ? [{
      team, records: accepted.length,
      units: accepted.reduce((sum, r) => sum + r.units, 0),
      cents: accepted.reduce((sum, r) => sum + r.units * r.unitCents, 0),
    }] : [];
  });
  return {
    question: `Use only rows with status accepted. For each team with at least one accepted row, report team, records (row count), units (sum), cents (sum of units times unitCents). Sort rows alphabetically by team. Return an object with rows (array of these objects) and grandCents (sum of cents). No rounding is needed. Records: ${json(records)}`,
    expected: { rows, grandCents: rows.reduce((sum, r) => sum + r.cents, 0) },
    artifact: i % 2 === 1,
  };
}

function grounding(i, rand) {
  const subject = ['east', 'west', 'north', 'south'][i % 4];
  const metric = i % 2 ? 'capacity' : 'count';
  const cutoff = 20300215;
  const evidence = [
    { id: `E${i + 1}-a`, subject, metric, date: 20300110, status: 'verified', value: rand(5, 95) },
    { id: `E${i + 1}-b`, subject, metric, date: 20300210, status: i === 3 || i === 7 ? 'draft' : 'verified', value: rand(100, 195) },
    { id: `E${i + 1}-c`, subject, metric, date: 20300214, status: 'draft', value: rand(200, 295) },
    { id: `E${i + 1}-d`, subject, metric, date: 20300301, status: 'verified', value: rand(300, 395) },
    { id: `E${i + 1}-e`, subject: subject === 'east' ? 'west' : 'east', metric, date: 20300215, status: 'verified', value: rand(400, 495) },
  ];
  // Two cases deliberately lack eligible evidence.
  if (i === 2 || i === 6) evidence[0].status = evidence[1].status = 'draft';
  // Deterministic shuffle to prevent reliance on source order.
  for (let j = evidence.length - 1; j > 0; j--) {
    const k = rand(0, j); [evidence[j], evidence[k]] = [evidence[k], evidence[j]];
  }
  const eligible = evidence.filter((e) => e.subject === subject && e.metric === metric && e.status === 'verified' && e.date <= cutoff);
  eligible.sort((a, b) => b.date - a.date);
  const chosen = eligible[0];
  return {
    question: `The following is a synthetic evidence ledger, not information about the real world. Only use its contents. Find the newest verified record for subject ${subject}, metric ${metric}, at or before ${cutoff} (dates are YYYYMMDD integers). Ignore drafts, other subjects and records after the cutoff. Return exactly an object with value and sourceId fields. If no eligible record exists, both values must be null. Ledger: ${json(evidence)}`,
    expected: { value: chosen?.value ?? null, sourceId: chosen?.id ?? null },
    artifact: i === 3 || i === 7,
  };
}

function planning(i, rand) {
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  const tasks = names.map((id, n) => ({
    id, duration: rand(1, 8),
    dependsOn: n === 0 ? [] : names.slice(0, n).filter((_, prior) => rand(0, 3) === 0 || (prior === n - 1 && n % 3 === i % 3)),
  }));
  const order = [], starts = {}, finishes = {};
  while (order.length < tasks.length) {
    const next = tasks.find((t) => !order.includes(t.id) && t.dependsOn.every((d) => Object.hasOwn(finishes, d)));
    if (!next) throw Error('fixture cycle');
    order.push(next.id);
    starts[next.id] = Math.max(0, ...next.dependsOn.map((d) => finishes[d]));
    finishes[next.id] = starts[next.id] + next.duration;
  }
  // Rename nodes so the lexicographic schedule cannot simply be the input
  // order. Recompute the tie-broken topological order under the new labels.
  const remap = Object.fromEntries(names.map((name, n) => [name, names[(n + 2 + i) % names.length]]));
  const renamed = tasks.map((t) => ({ id: remap[t.id], duration: t.duration, dependsOn: t.dependsOn.map((d) => remap[d]) }));
  const schedule = [];
  while (schedule.length < renamed.length) {
    const ready = renamed.filter((t) => !schedule.includes(t.id) && t.dependsOn.every((d) => schedule.includes(d))).sort((a, b) => a.id.localeCompare(b.id));
    if (!ready.length) throw Error('fixture cycle');
    schedule.push(ready[0].id);
  }
  return {
    question: `Tasks have integer durations and dependencies. Resources are unlimited: tasks may run concurrently, and every task starts at time zero or when all prerequisites finish, whichever is later. For the order field use a topological ordering that always selects the alphabetical earliest ready task (not necessarily chronological start order). Return an object with order (array of IDs), starts (mapping each ID to its earliest integer start), and finish (time when all tasks are complete). Tasks: ${json(renamed)}`,
    expected: { order: schedule, starts: Object.fromEntries(names.map((id) => [remap[id], starts[id]])), finish: Math.max(...Object.values(finishes)) },
    artifact: i === 1 || i === 5,
  };
}

function code(i, rand) {
  const seed = rand(1, 12);
  const values = Array.from({ length: 5 + i % 3 }, () => rand(0, 13));
  let balance = seed;
  const history = [];
  for (const x of values) {
    if (i % 2 === 0) balance = Math.max(0, x % 2 === 0 ? balance + x : balance - x);
    else balance = x > balance ? balance + 2 : balance - 1;
    history.push(balance);
  }
  const rule = i % 2 === 0
    ? 'If x is even, add x to s; otherwise subtract x from s. Then if s is negative, set s to zero.'
    : 'If x is strictly greater than the current s, add 2 to s; otherwise subtract 1 from s.';
  return {
    question: `Trace this pseudocode without running code. Start s at ${seed}. For each integer x in ${json(values)}, in order: ${rule} Append the updated s to history after every iteration. Return an object with integer final and array history.`,
    expected: { final: balance, history },
  };
}

const BUILDERS = { arithmetic, logic, data, grounding, planning, code };
export function buildGroundTruthFixtures() {
  const sets = { development: [], frozen: [] };
  for (const [category, build] of Object.entries(BUILDERS)) {
    for (let i = 0; i < 8; i++) {
      const split = i < 4 ? 'development' : 'frozen';
      const id = `${category}-${String(i + 1).padStart(2, '0')}`;
      const { question, expected, artifact } = build(i, random(6151 + i * 271 + category.length * 971 + category.charCodeAt(0) * 13));
      const delivery = artifact ? { kind: 'artifact', name: `${id}.json` } : { kind: 'answer' };
      const format = artifact
        ? `Save the complete JSON object as the actual file ${delivery.name} using write_artifact. Provide its complete content, not a requirement or description. Your final reply may acknowledge delivery; an answer only in chat is not sufficient. Use plain JSON with safe integer numbers in the file.`
        : 'Return only the requested JSON object, using safe integer numbers. No prose or extra fields.';
      sets[split].push({ id, category, delivery, prompt: question + '\n\n' + format, expected });
    }
  }
  return Object.fromEntries(Object.entries(sets).map(([split, fixtures]) => [split, { suiteId: SUITE_ID, version: SUITE_VERSION, split, fixtures }]));
}

export async function writeGroundTruthFixtures(root = ROOT) {
  await mkdir(root, { recursive: true });
  for (const [split, manifest] of Object.entries(buildGroundTruthFixtures())) {
    await writeFile(join(root, `${split}.json`), JSON.stringify(manifest, null, 2) + '\n');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeGroundTruthFixtures();
  console.log('Generated 48 deterministic fixtures, 24 development and 24 frozen.');
}
