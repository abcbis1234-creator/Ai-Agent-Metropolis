# Teacher Council and Evidence Foundry

The Teacher Council is a provenance-first boundary for collecting lessons from multiple approved model providers. The current implementation is intentionally offline and deterministic: it does not call a model, train weights, write a dataset, or enable external inference.

## Contract

`lib/evaluation/teacher-council.mjs` exposes `curateTeacherLesson(...)`. A lesson is training-eligible only when all of these gates pass:

- At least two distinct teachers provide a response.
- Each teacher has an explicit `rights: "approved"` decision, a reviewed terms or license URL, and a hashable license receipt bound to the exact provider/model pair. The receipt records the license identifier, terms date, training decision, reviewer, conclusion, and naming obligations.
- The data class is `public` or `synthetic` by default. `approved-private` requires an explicit policy opt-in and approval from every teacher.
- Teacher and candidate outputs pass the repository's document security checks. Secrets, invisible-character smuggling, and prompt-injection patterns are rejected.
- An independent verifier reports `status: "passed"`, `independent: true`, a verifier version, and named checks.
- The candidate output is recorded separately from teacher agreement. Unanimity is evidence about agreement, not proof of correctness.
- Hashes, teacher/provider/model identities, usage metadata, policy class, verification, and source URLs remain attached to the lesson.

The function returns a bounded evidence record and a `trainingExample` projection. The projection is not an approval to train a production model; it is an input to a later dataset review and held-out evaluation process.

## Example shape

In this example, `localReceipt` and `apiReceipt` are created with `createLicenseReceipt(...)` from `lib/training/license-ledger.mjs`; each receipt must match its teacher's provider and model and have `trainingAllowed: "approved"`. The other decisions are `"blocked"` and `"needs-review"`.

```js
const lesson = curateTeacherLesson({
  lessonId: 'lesson-001',
  task: 'Explain how to validate a structured response.',
  dataClass: 'synthetic',
  createdAt: Date.now(),
  teachers: [
    {
      id: 'local-teacher',
      provider: 'ollama',
      model: 'approved-local-model',
      accessMode: 'local',
      rights: 'approved',
      dataPolicy: 'synthetic-only',
      licenseUrl: 'https://example.test/model-license',
      licenseReceipt: localReceipt,
      reviewedAt: '2026-12-06',
    },
    {
      id: 'api-teacher',
      provider: 'approved-api',
      model: 'approved-api-model',
      accessMode: 'api',
      rights: 'approved',
      dataPolicy: 'public-only',
      termsUrl: 'https://example.test/provider-terms',
      licenseReceipt: apiReceipt,
      reviewedAt: '2026-12-06',
    },
  ],
  responses: [
    { teacherId: 'local-teacher', output: 'Validate the schema first.' },
    { teacherId: 'api-teacher', output: 'Validate the schema first.' },
  ],
  candidate: {
    source: 'verified-synthesis',
    output: 'Validate the schema first, then reject malformed fields.',
  },
  verification: {
    status: 'passed',
    independent: true,
    method: 'deterministic-schema-and-unit-tests',
    verifierVersion: 'tests/1',
    checks: ['schema', 'security', 'unit-tests'],
    score: 1,
  },
});
```

## What is deliberately not implemented yet

This boundary does not assume that free model outputs may be used for training. Provider/model rights must be reviewed and recorded in `lib/training/license-ledger.mjs` before a teacher is marked approved. The receipt is an auditable software assertion, not legal advice or a substitute for counsel. It also does not perform consensus-as-truth, automatic model promotion, fine-tuning, LoRA/QLoRA, or autonomous collection of private data.

The next safe layers are a server-side teacher adapter, a signed dataset-review package, a held-out benchmark, and an operator-approved local trainer. Training should remain disabled until dataset provenance, exact model licenses, privacy policy, and evaluation gates are all present.
