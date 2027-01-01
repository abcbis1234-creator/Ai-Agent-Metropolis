# Private examiner — programming transfer exams

## Purpose

Metropolis Academy practice is public and adaptive. A practice pass, a provider's claim, or a score from the committed benchmark is not proof of unseen competence. This examiner creates fresh, randomly generated, balanced questions on demand instead of committing another public answer key. It is an offline operator tool, **not** a server endpoint or automatic certification service.

The one-hour exam supports three profiles. Binary search and Python fundamentals each contain 24 synthetic tasks. The default binary-search profile contains six in each area:

- Sorted order and ties, including descending lists and inversions.
- Inclusive interval updates, target equality and exhausted ranges.
- Duplicate first/last positions and insertion in either order.
- Complete search traces with first/last/midpoint, absent and out-of-range targets.

The Python fundamentals profile contains four independently generated variants in each of six areas: integer arithmetic and reassignment (including signed divisors), chained comparisons, stepped and empty ranges and break, default/keyword function parameters, list copying/mutation and negative indexing, and fixing a list traversal's start bound. Its templates and oracle are separate from practice.

The program-construction profile has **12 tasks with 10 independent evaluation cases per task (120 case evaluations, including 96 examiner-only inputs)**. It uses three variants per topic: interval decisions, counting with interval membership, distance/conditional sums, and contiguous runs including decreasing and equal-value runs. These are distinct from practice problems. The submitted JSON answer contains a function body, interpreted using the same reviewed bounded grammar but independently generated cases and independent mathematical reference functions. Every case must pass for a task to pass. Receipts show task totals, per-task example/hidden-case counts, and aggregate `evaluationCases` (passed/total). They never include private inputs, reference values or raw programs.

The binary-search oracle uses adjacent comparisons, a bounded midpoint check, full enumeration for duplicate ranges, and recursive sliced search traces. It never evaluates candidate code. Case IDs are random; inputs vary across exams; topic order is shuffled. No question has a committed expected answer, and no hints are copied from Academy. The generator and oracle are still public code: the **concrete future questions** are unknown until issuance, not the underlying algorithm. Cases are correlated and narrow; a high score does not establish general programming skill.

## Trusted operator workflow

No API, credentials, model download, or extra dependency is required. Run the examiner on a machine/directory the candidate cannot access. Treat this as a manual exam, not a way to bypass model/provider restrictions or obtain evidence without observation.

```sh
# Create a NEW directory outside the repository. Use a non-sensitive label.
npm run --silent eval:private-exam -- create /tmp/metropolis-exam-ada-001 ada-fixture
# Explicit Python profile (both profiles use the same score command):
npm run --silent eval:private-exam -- create /tmp/metropolis-python-ada-001 ada-fixture python-fundamentals
# Construction profile (12 tasks, 120 evaluation cases):
npm run --silent eval:private-exam -- create /tmp/metropolis-construction-ada-001 ada-fixture program-construction
```

On POSIX the CLI requires a private 0700 examiner directory, creates 0600 files, and refuses a directory in the project checkout. A directory such as /tmp is appropriate for a short demonstration, but use storage controlled by the examiner for real assessments. Do not copy the whole directory to a candidate, commit it, or send it to a provider. The CLI will not create or overwrite an existing exam directory.

- **private-plan.json:** examiner-only plan, inputs, random secret nonce, issue/expiry time and candidate label.
- **questions.json:** the shareable question packet, hashes, exam ID, expiry, and response contract. It omits the private nonce, candidate label and reference answers.
- **receipt.json:** created after accepting a complete candidate submission, with counts, hashes, requested question IDs, reasons and an explicit uncertified status. No raw answers, reference values or prompts are included.

The plan and packet record the profile version. Existing binary-search plans and receipts retain their original format and algorithm. The public packet binds every prompt and the private plan with SHA-256. A fresh 256-bit private nonce prevents guessing a commitment using just the public data. Keep the original question packet independently; the score command checks the packet against the plan. These hashes are consistency checks, not third-party signatures or an immutable audit log. A person controlling the examiner files can replace or delete them.

Present only the question packet to the candidate, without access to the private workspace or other answers. Keep all raw answers, including errors and refusals. Record actual observed model identity and collection method separately if available. The response is a JSON object of the following shape (example, not a complete submission):

```json
{
  "schema": "metropolis/private-exam@1/submission",
  "examId": "copy from questions.json",
  "planHash": "copy from questions.json",
  "results": [
    {
      "id": "copy exact question id",
      "promptHash": "copy exact question prompt hash",
      "answer": "{\"index\":-1,\"visited\":[4,1,0]}"
    }
  ]
}
```

For a construction question the raw answer string is JSON containing only a body field, e.g. `{"body":"return 0"}` (illustrative, not a valid general solution). All three profiles retain the same submission envelope. Every issued question needs one row, without extra fields; each answer is an unedited response string (up to 2048 bytes, 64 KiB outer file maximum). Empty or invalid answers are incorrect, not missing data to conceal. Supplying a wrong ID, duplicate row, extra score/answer field, changed packet or expired exam rejects the submission before any grade is returned. The operator can correct invalid packaging without changing the original responses; the examiner cannot itself verify that the human preserved them.

```sh
npm run --silent eval:private-exam -- score /tmp/metropolis-exam-ada-001 /path/to/submission.json
```

Once a complete in-date submission is accepted, the CLI exclusively creates and syncs receipt.json before printing the result. A second scoring attempt is rejected, including concurrent invocations. A crash leaving a partial receipt consumes the workspace; review it instead of blindly retrying. File permissions are a local boundary, not an OS sandbox, and are not enforced the same way on Windows. The examiner must keep the private directory under their control. Use one fresh exam per candidate attempt; do not cherry-pick among multiple attempts.

## Evidence and certification

The report explicitly says `identity: externally_supplied_answers_not_attested` and `certification: not_assessed`. All 24 exact answers (binary search/Python) or all 12 construction tasks (each with 10 passing cases) are required for an `all_exercises_passed` result, but there is no direct promotion, signed attestation, ranking, memory modification, model routing update, or new agent permission. Nothing here proves that a particular model executed the recorded answers; a trusted independent examiner still needs observed identity, a reviewed capability-specific suite, real security/regression/transfer controls and a separate signature under the existing evidence contract. Do not fabricate these gates from this receipt.

The existing signed competence registry now revalidates the currently selected assessment on every status query: its signature, owner/citizen/capability identity, current manifest and suite, trusted key, expiry, thresholds and stored outcome must match. A delayed older assessment cannot override a newer one. Ambiguous identical issue times require new evidence. Strict store acknowledgement is mandatory; an uncertain failed write blocks further assessment until reconciliation. The model assumes a trusted single-writer store, not a tamper-proof ledger or distributed database.

## Verification

```sh
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 node --test tests/private-exam.test.mjs tests/python-academy.test.mjs tests/construction-exam.test.mjs tests/competence.test.mjs
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 npm run verify
```

Tests cover independently known edge answers, 32 generated exams (768 questions), recursive trace cross-checks, incorrect/refused/malformed answers, packet tampering, duplicate/expired/cross-exam submissions, disk file permissions, no repository writes, concurrent score exclusivity and replay, and current signed-evidence validity. Python tests additionally cover 32 fresh exams (768 questions), balanced boundary variants, malformed and cross-version plans, and the CLI. The optional CPython cross-check runs 672 trusted templates from both Python modules, never learner-supplied code. All test answers are reference controls, never actual model evaluations.

Construction-specific controls cover 16 generated exams (192 tasks, 1,920 evaluation cases), independent known examples, hidden-case omission from the packet, malformed and altered plans, version mismatch, one-time CLI scoring and negative program controls. The optional CPython cross-check evaluates 480 repository-authored solution cases; it never runs learner-supplied code. The underlying interpreter and generator are public, and the exam is finite, not proof of general programming skill.
