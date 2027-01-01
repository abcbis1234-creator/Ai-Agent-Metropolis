# Metropolis Academy — guided and model practice

The Academy adds a real, local, question-driven curriculum for persistent citizens. A deterministic examiner checks the exact answer independently of any model's prose. Manual practice requires no credential, provider, generated-code execution, new dependency or paid operation.

Open **Citizen Academy** from the home page (or `/academy.html`), choose or create a citizen, and select a curriculum. The interface defaults to **Python fundamentals**; existing API clients still default to **Binary search**. Progress does not reset when switching curricula or tracks.

| Python topic | What the exercises test |
| --- | --- |
| Variables | Assignment, operator precedence, signed integer floor division and remainder |
| Conditions | Branch selection, comparisons, Boolean combinations |
| Loops | Exclusive endpoints, descending ranges, accumulators and continue |
| Functions | Defaults, return values, nested calls |
| Collections | List mutation, aliasing, independent slices |
| Debugging | Single-argument off-by-one repairs, corrected totals |

A third curriculum, **Program construction**, moves beyond predicting an exact output. It requires the learner to write a restricted Python-style function body that solves a problem on **16 cases**: two public examples and fourteen additional fixed-edge/randomized cases. Only the examples are sent to the learner or requested model. All case outputs must match, without requiring a specific source implementation.

| Construction topic | What the learner creates |
| --- | --- |
| Decision functions | A function handling multiple branches and boundaries |
| Filter and count | A loop counting elements that satisfy conditions |
| Conditional accumulators | A sum with per-element rules |
| Longest contiguous run | An algorithm tracking current and best run lengths |

Select Program construction, choose a topic, and enter the body directly in the editor (no function signature); the interface wraps it in an exact JSON `{"body":"..."}` answer. External API/model answers use the same JSON shape with escaped newlines. Scores show example and additional-case passes; the grader does not expose additional inputs, expected values, or raw submitted code in progress or result history. A wrong or invalid program receives guided feedback and a new exercise; completion still requires two consecutive fresh transfer passes.

The bounded interpreter accepts assignments, integer arithmetic, strict Boolean comparisons (equal-type scalar comparisons), short-circuit Boolean operators, if/else, iteration over integer input lists, len(list), and integer returns. Source is fully parsed before evaluation, including unreachable branches. It does not pass submissions to a host Python or JavaScript interpreter, shell or VM, and does not permit custom function calls, imports or dynamic host access. There is no object property access, indexing, user-created lists, strings, while, recursion, external tools or file/network access. Limits: 1600 ASCII bytes, 32 nonblank lines, 3 nested blocks, 80 tokens per expression, 1500 evaluation operations per case, input lists of at most 16 integers, integers bounded to ±1,000,000,000. Each case uses fresh local variables; an invalid program, runtime/type error, wrong output or exceeded budget cannot pass. This is a deliberately constrained language for algorithm exercises, not a general-purpose Python runtime or a sandbox for arbitrary code.

The earlier four binary-search topics remain available: sorted input, midpoint/bound updates, lower bound and duplicates, and complete search traces. Python prompts contain fixed, trusted code templates with fresh bounded integer inputs. The learner submits JSON values, not executable programs. Concept notes appear during guided practice; transfer questions introduce an additional concept or harder combination. The operator or an external agent can supply an answer; the Academy does not pretend that an LLM actually answered if it did not. No scripted model results are passed off as real inference.

## Protocol

All Academy endpoints use the existing server authentication and citizen ownership contract. Without a configured API token/session, identity headers are development-only, not public multi-tenant authentication.

- `GET /api/citizens/:citizenId/academy`: list binary-search topics by default; add `?curriculum=python-fundamentals` for Python or `?curriculum=program-construction` for program construction. Includes the selected version, available curricula, current state, non-sensitive recent outcome records and pending public prompts. Unknown curricula are rejected.
- `POST /api/citizens/:citizenId/academy/:topicId/start`: body `{}`; returns a fresh question or the existing unfinished question. No repeated issuance per topic while an exercise is active.
- `POST /api/citizens/:citizenId/academy/:topicId/submit`: body contains **only** `questionId` and `answer` (the exact JSON answer as a string, maximum 4096 bytes). The server compares against a computed target or evaluates a restricted function body against multiple independent case outputs. The answer cannot supply a score, evidence or permission update.
- A retry of the same recent question and exact answer is idempotent. Different or stale answers for an already answered question are rejected.
- A failed exercise leads to a guiding question and fresh practice input. A passed practice or diagnostic advances to transfer, with harder inputs or code variants and no guiding question in the new prompt. Any wrong transfer returns the topic to guided practice. Two consecutive correct transfer exercises finish this practice topic.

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

State schema 8 migrates existing stores, preserving citizens and signed assessments. The existing JSON/SQLite store persists separate bounded progress records per citizen/topic/track; recent history retains at most 24 outcomes with question/answer hashes (not raw submitted answers). A curriculum version change starts fresh practice for the affected curriculum only. Topic IDs are globally unique; old binary-search IDs, version and persisted records remain unchanged. Each topic has a 10,000-attempt ceiling. Store writes are acknowledged strictly; on ambiguous persistence failure the Academy instance refuses further practice until state is reconciled. The current storage model assumes one writer process, not distributed transactions.

## Model practice — explicit, bounded and governed

Select **Model practice** in the Academy. Start an exercise, then select **Request one model answer**. The server sends only the generated synthetic prompt and a fixed exercise instruction to its existing governed hosted routing path. It does not send citizen names, private memory, API credentials in prompts, or grader answers. No new provider, connector, key, local model or dependency is required. Existing server admission is necessary and is checked again by the router; offline mode, explicit mock mode, missing credentials or lack of an admitted route never produce a simulated practice success.

The model track has separate levels, questions and history from manual submissions. It does not represent a trained or fine-tuned citizen. Later questions adapt to the deterministic grade through the existing practice/transfer curriculum. Different admitted models can answer different exercises; recorded levels are for the citizen's practice session, not a model-specific benchmark.

- `GET /api/citizens/:citizenId/academy/model`: separate progress; accepts the same optional curriculum query.
- `POST /api/citizens/:citizenId/academy/model/:topicId/start`: empty object, issue or resume a question.
- `POST /api/citizens/:citizenId/academy/model/:topicId/attempt`: only `questionId`, never caller-supplied answer, model ID, prompt, or score. Request selection, quota and pre-output fallback remain inside the shared route.
- `POST /api/citizens/:citizenId/academy/model/:topicId/discard`: only `questionId`, discard an inactive or interrupted question without a grade. A new question uses a fresh sequence.

A durable reservation precedes outbound inference. A repeated graded question returns its prior recent result; duplicate pending requests are rejected. A failure before output may fall back within the governed chain, but a failed or uncertain exercise is not automatically retried. After a restart or failure, refresh; if the request has stopped, discard before starting a new question. A live request cannot be discarded. The track is bounded by 10,000 issued exercises per topic, two active model exercises per instance, a 30-second request deadline, 512 output tokens per provider and a 4096-byte answer ceiling. Disconnect, server drain and kill switch cancel active requests. Quota/admission limits still apply across all governed usage.

Only a complete nonempty hosted stream with a reported normal stop is graded. A complete invalid JSON answer is graded incorrect; truncated, oversized, cancelled or uncertain streams receive no grade. A recent graded result includes requested provider/model identity (not attestation), route events and hashes. An ungraded failure keeps its sanitized trace until the question is discarded. Raw answer and reasoning text are not persisted. Transport health observations remain part of the shared router, but the practice grade never updates model ranking. This is not a confidential exam, a guarantee of zero cost on a misconfigured account, or an unattended training service.

## Verify

```sh
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 node --test tests/academy.test.mjs tests/academy-model.test.mjs tests/python-academy.test.mjs tests/program-construction.test.mjs tests/construction-exam.test.mjs
VILLAGE_SKIP_DOTENV=1 VILLAGE_OFFLINE=1 npm run verify
```

Controls cover known answers, wrong/malformed outputs, fresh inputs, negative transfer, replay, ownership, restart for JSON and SQLite, migration, persistence failure, and real HTTP requests. All tasks are public synthetic practice. A model with access to the code can inspect the evaluator; new numeric inputs do not constitute a confidential holdout. Python fundamentals tests code reading and tightly constrained repairs; program construction tests small algorithm implementation using a bounded subset, not arbitrary program construction. The fixed curricula do not exercise general programming skill, weight updates, long-term retention, actual source research or independent provider competence. The model track uses synthetic transport fixtures in tests, not actual external inference. The separate [private examiner](PRIVATE_EXAM.md) issues independently graded transfer questions for all three curricula. Live provider evaluation remains a subsequent reviewable slice, not claimed here. The optional CPython test cross-checks 672 repository-authored practice/exam templates without executing submitted answers; Python is not an application dependency.

Construction tests include known interpreter behavior, forbidden syntax including unreachable branches, type/magnitude/step bounds, 1,536 generated practice case evaluations, multiple implementations, hard-coded example rejection, storage and HTTP isolation. An optional CPython test independently compares 768 trusted reference-program cases; no candidate body is executed by CPython. Separate private construction exams add distinct problems and examiner-only cases. Practice inputs remain public synthetic material and the generated extra cases are not a confidential independent holdout when a learner has access to the server store.
