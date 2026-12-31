# Metropolis Academy — guided practice, first slice

The Academy adds a real, local, question-driven curriculum for persistent citizens. A deterministic examiner checks the exact answer independently of any model's prose. No credential, provider, generated-code execution, new dependency or paid operation is necessary.

Open **Citizen Academy** from the home page (or `/academy.html`), choose or create a citizen, and work through four binary-search topics: sorted input, midpoint/bound updates, lower bound and duplicates, and complete search traces. The operator or an external agent can supply an answer; the Academy does not pretend that an LLM actually answered if it did not. No scripted model results are passed off as real inference.

## Protocol

All Academy endpoints use the existing server authentication and citizen ownership contract. Without a configured API token/session, identity headers are development-only, not public multi-tenant authentication.

- `GET /api/citizens/:citizenId/academy`: list all topics, current state, non-sensitive recent outcome records and pending public prompts.
- `POST /api/citizens/:citizenId/academy/:topicId/start`: body `{}`; returns a fresh question or the existing unfinished question. No repeated issuance per topic while an exercise is active.
- `POST /api/citizens/:citizenId/academy/:topicId/submit`: body contains **only** `questionId` and `answer` (the exact JSON answer as a string, maximum 4096 bytes). The server compares against a computed target. The answer cannot supply a score, evidence or permission update.
- A retry of the same recent question and exact answer is idempotent. Different or stale answers for an already answered question are rejected.
- A failed exercise leads to a guiding question and fresh practice input. A passed practice or diagnostic advances to transfer, with longer lists and no guiding question in the new prompt. Any wrong transfer returns the topic to guided practice. Two consecutive correct transfer exercises finish this practice topic.

## Practice levels (not competence ratings)

| Level | Observable event |
| --- | --- |
| 0 | No graded exercise |
| 1 | Incorrect/invalid answer, needs guided practice |
| 2 | Correct guided practice |
| 3 | Correct unassisted diagnostic |
| 4 | One correct fresh transfer |
| 5 | Two consecutive correct fresh transfers |

Levels can decrease after an incorrect answer. Level 5 means only **practice complete for this version**, never "agent mastered binary search" or "citizen is certified." Every response labels certification as `not_assessed`. The existing independent signed competence registry remains the sole certification mechanism; practice does not modify skills, capability status, memories or model routing.

State schema 8 migrates existing stores, preserving citizens and signed assessments. The existing JSON/SQLite store persists one bounded progress record per citizen/topic; recent history retains at most 24 outcomes with question/answer hashes (not raw submitted answers). A curriculum version change starts fresh practice. Each topic has a 10,000-attempt ceiling. Store writes are acknowledged strictly; on ambiguous persistence failure the Academy instance refuses further practice until state is reconciled. The current storage model assumes one writer process, not distributed transactions.

## Verify

```sh
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 node --test tests/academy.test.mjs
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 npm run verify
```

Controls cover known answers, wrong/malformed outputs, fresh inputs, negative transfer, replay, ownership, restart for JSON and SQLite, migration, persistence failure, and real HTTP requests. All tasks are public synthetic practice. A model with access to the code can inspect the evaluator; new numeric inputs do not constitute a confidential holdout. The fixed curriculum does not exercise general programming skill, weight updates, long-term retention, actual source research or independent provider competence. Automated tutoring via the governed provider path, additional curricula, private held-out examination and real-provider evaluation are subsequent reviewable slices, not claimed here.
