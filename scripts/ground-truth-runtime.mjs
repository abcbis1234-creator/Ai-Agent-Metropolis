// CLI-only local harness. Never imported by server or exposed as a tool.
// The caller starts this in a dedicated Node process. Explicitly discard
// inherited credentials before importing the runtime (including dotenv).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadGroundTruthSuite, gradeGroundTruthMission, summarizeGroundTruth } from '../lib/evaluation/ground-truth.mjs';

export async function runIsolatedGroundTruth({ split = 'development', control = false } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'metropolis-ground-truth-'));
  // This module must only run inside the standalone CLI process, never inside
  // a server or in-process test. No copied .env files, user memory or keys.
  const path = process.env.PATH;
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, {
    ...(path ? { PATH: path } : {}),
    HOME: temp, LANG: 'C.UTF-8', VILLAGE_SKIP_DOTENV: '1',
    VILLAGE_OFFLINE: '1', VILLAGE_PROVIDER: 'mock', GENESIS_ENABLED: '0',
  });
  let fetchAttempts = 0;
  globalThis.fetch = async () => { fetchAttempts++; throw Error('network fetch blocked in ground-truth offline harness'); };
  try {
    const { Store } = await import('../lib/store.mjs');
    const { orchestrate } = await import('../lib/orchestrator.mjs');
    const { artifactStore } = await import('../lib/evaluation/artifact-store.mjs');
    const { listProviders } = await import('../lib/llm.mjs');
    // Fail before invoking anything if a future adapter is configured despite
    // the sanitized environment. Offline is also enforced by the tool scope.
    if (Object.values(listProviders()).some((p) => p.id !== 'mock' && p.configured)) throw Error('non-mock provider configured inside offline harness');

    const suite = await loadGroundTruthSuite({ split });
    const results = [];
    const selected = control ? [suite.fixtures.find((f) => f.delivery.kind === 'artifact')] : suite.fixtures;
    const runtimeControls = [];
    for (const fixture of selected) {
      const store = new Store(join(temp, fixture.id + '.json'));
      await store.load();
      const conversationId = 'ground-truth-' + fixture.id;
      const run = store.createRun({ conversationId, provider: 'mock', user: 'ground-truth', mission: fixture.prompt });
      const events = [];
      try {
        if (control) {
          // A known-plan positive control, not a model score: execute the real
          // artifact-writing tool through the real checkpointed orchestrator.
          const steps = [{ tool: 'write_artifact', args: { name: fixture.delivery.name, content: JSON.stringify(fixture.expected) } }];
          await store.saveCheckpoint(run.id, 'plan', { planText: JSON.stringify({ steps }), steps }, { strict: true });
        }
        try {
          for await (const event of orchestrate({
            message: fixture.prompt, provider: 'mock', user: 'ground-truth',
            store, runId: run.id, conversationId, signal: AbortSignal.timeout(8000),
            allowedTools: ['calculator', 'write_artifact'], resume: control,
          })) events.push(event);
        } catch { events.push({ type: 'error' }); }
        const readArtifact = (id, name) => artifactStore.readArtifact(id, name);
        const grade = await gradeGroundTruthMission(fixture, { runId: run.id, events, readArtifact });
        results.push(grade);
        if (control) {
          runtimeControls.push({ control: 'real_tool_delivery', passed: grade.pass, reason: grade.reason });
          // Change the actual environment, not the trace, after a known valid
          // execution. Declared hashes must no longer match the delivered bytes.
          await artifactStore.saveArtifact(run.id, fixture.delivery.name, '{}');
          const tampered = await gradeGroundTruthMission(fixture, { runId: run.id, events, readArtifact });
          runtimeControls.push({ control: 'tampered_file_rejected', passed: !tampered.pass && tampered.reason === 'artifact_bytes_mismatch', reason: tampered.reason });
          await artifactStore.deleteRun(run.id);
          const missing = await gradeGroundTruthMission(fixture, { runId: run.id, events, readArtifact });
          runtimeControls.push({ control: 'missing_file_rejected', passed: !missing.pass && missing.reason === 'artifact_unreadable', reason: missing.reason });
        }
      } finally {
        await store.flush();
        await store.close();
        await artifactStore.deleteRun(run.id);
      }
    }
    if (fetchAttempts !== 0) throw Error('offline harness attempted external fetch; refusing evaluation report');
    if (control) return { mode: 'real-runtime-synthetic-control', promotable: false, fetchAttempts,
      passed: runtimeControls.filter((c) => c.passed).length, total: runtimeControls.length, checks: runtimeControls };
    return { ...summarizeGroundTruth(suite, results, { mode: 'offline-mock', candidateLabel: 'mock' }), fetchAttempts };
  } finally { await rm(temp, { recursive: true, force: true }); }
}
