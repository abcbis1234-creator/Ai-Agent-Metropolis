import test from 'node:test';
import assert from 'node:assert/strict';
import { runTool } from '../lib/tools.mjs';
import { artifactStore } from '../lib/evaluation/artifact-store.mjs';
import { SecurityReviewer } from '../lib/security.mjs';
import { gatherArtifacts, withArtifacts, finalizeAnswer } from '../lib/orchestrator.mjs';

// The requirement-mode write_artifact test drives the openai provider with a
// stubbed fetch; give it a dummy key (test-only) so chatStream does not fail
// fast on the missing credential.
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? 'test-openai-key';

function sseResponse(text) {
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return {
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    }),
  };
}

const tmpRun = () => `test-artifact-${Date.now()}-${Math.random().toString(36).slice(2)}`;

test('write_artifact saves exact content and is list/readable', async () => {
  const runId = tmpRun();
  try {
    const out = await runTool('write_artifact', { filename: 'hello.py', content: 'def main():\n    return 42\n' }, { runId });
    assert.match(out, /saved hello\.py/);
    const list = await artifactStore.listArtifacts(runId);
    assert.deepEqual(list.map((a) => a.name), ['hello.py']);
    assert.equal(await artifactStore.readArtifact(runId, 'hello.py'), 'def main():\n    return 42\n');
  } finally {
    await artifactStore.deleteRun(runId);
  }
});

test('write_artifact rejects traversal names and secret material', async () => {
  const runId = tmpRun();
  try {
    await assert.rejects(() => runTool('write_artifact', { filename: '../evil.py', content: 'x' }, { runId }), /invalid artifact filename/);
    await assert.rejects(
      () => runTool('write_artifact', { filename: 's.py', content: 'api_key = "sk-abcdefghijklmnop1234567890"' }, { runId }),
      /secret material/,
    );
  } finally {
    await artifactStore.deleteRun(runId);
  }
});

test('write_artifact generates content from a requirement via the model', async () => {
  const runId = tmpRun();
  const originalFetch = globalThis.fetch;
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  globalThis.fetch = async () => sseResponse('def add(a, b):\n    return a + b\n');
  try {
    const out = await runTool(
      'write_artifact',
      { filename: 'gen.py', requirement: 'a function that adds two numbers', language: 'python' },
      { runId, provider: 'openai' },
    );
    assert.match(out, /saved gen\.py/);
    assert.equal((await artifactStore.readArtifact(runId, 'gen.py')).trim(), 'def add(a, b):\n    return a + b');
  } finally {
    globalThis.fetch = originalFetch;
    await artifactStore.deleteRun(runId);
  }
});

test('security gate allows safe write_artifact and denies secret content', async () => {
  const s = new SecurityReviewer({ store: {}, provider: 'mock' });
  const ok = await s.gate({ tool: 'write_artifact', args: { filename: 'a.py', content: 'def x():\n    return 1\n' }, user: 't', runId: 'r1' });
  assert.equal(ok.verdict, 'allow');
  const bad = await s.gate({ tool: 'write_artifact', args: { filename: 'b.py', content: 'password = "hunter2hunter2"' }, user: 't', runId: 'r2' });
  assert.equal(bad.verdict, 'deny');
  assert.ok(bad.reasons.some((r) => /secret/.test(r)));
});

test('withArtifacts appends missing artifacts and dedups present ones', () => {
  const arts = [
    { name: 'a.py', content: 'print(1)' },
    { name: 'b.md', content: '# hi' },
  ];
  assert.equal(withArtifacts('done', arts), 'done\n\n## Artifacts\n\n### a.py\n```python\nprint(1)\n```\n\n### b.md\n```markdown\n# hi\n```');
  // already present -> unchanged
  const withBoth = 'done\n\n## Artifacts\n\n### a.py\n```python\nprint(1)\n```\n\n### b.md\n```markdown\n# hi\n```';
  assert.equal(withArtifacts(withBoth, arts), withBoth);
  // no artifacts -> passthrough
  assert.equal(withArtifacts('done', []), 'done');
  assert.equal(withArtifacts('done', undefined), 'done');
});

test('finalizeAnswer gathers stored artifacts and appends them to the answer', async () => {
  const runId = tmpRun();
  try {
    await artifactStore.saveArtifact(runId, 'note.md', '# Result\nall good');
    const { content, artifacts } = await finalizeAnswer('Here is the result.', runId);
    assert.deepEqual(artifacts.map((a) => a.name), ['note.md']);
    assert.match(content, /## Artifacts/);
    assert.match(content, /# Result\nall good/);
    assert.match(content, /### note\.md/);
  } finally {
    await artifactStore.deleteRun(runId);
  }
});