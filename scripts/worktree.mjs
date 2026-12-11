// Ephemeral git worktree CLI for agent runs.
//
//   node scripts/worktree.mjs create <runId> [--base <ref>]
//   node scripts/worktree.mjs status <runId>
//   node scripts/worktree.mjs commit <runId> <message...>
//   node scripts/worktree.mjs merge  <runId> --verified-by <name>
//   node scripts/worktree.mjs discard <runId>
//
// merge refuses to run without --verified-by (verifier/critic attestation).
import { WorktreeManager } from '../lib/worktree.mjs';

const [cmd, runId, ...rest] = process.argv.slice(2);
if (!['create', 'status', 'commit', 'merge', 'discard'].includes(cmd) || !runId) {
  console.error('usage: worktree.mjs <create|status|commit|merge|discard> <runId> [...]');
  process.exit(2);
}
const valueAfter = (flag) => { const i = rest.indexOf(flag); return i >= 0 ? rest[i + 1] : undefined; };
const wm = new WorktreeManager();

try {
  if (cmd === 'create') console.log(JSON.stringify(await wm.create(runId, { base: valueAfter('--base') ?? 'HEAD' }), null, 2));
  else if (cmd === 'status') console.log(JSON.stringify(await wm.status(runId), null, 2));
  else if (cmd === 'commit') console.log(JSON.stringify(await wm.commit(runId, rest.join(' ')), null, 2));
  else if (cmd === 'merge') console.log(JSON.stringify(await wm.squashMerge(runId, { verifiedBy: valueAfter('--verified-by') }), null, 2));
  else if (cmd === 'discard') console.log(JSON.stringify(await wm.discard(runId), null, 2));
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
