# Sentinel — Arbeitsplan und Prüfprotokoll (Entwurf, 01.01.2027)

AI-assisted planning document, **not a submission and not a record of student work already performed**. For Jugend forscht 2028, verify the then-current official rules and deadlines. Do not copy this as the student's own scientific work.

## Step 0 — student action

Ask an Informatik or Mathematik teacher (or other suitable mentor) for feedback on the research question, independent testing, and the limits of AI assistance. This is a recommended project requirement, **not an eligibility requirement**: the [official FAQ](https://www.jugend-forscht.de/teilnahme/wichtige-infos/faq/braucht-man-eine-projektbetreuerin-oder-einen-projektbetreuer.html) says supervision is optional and up to two supervisors may be designated. No supervisor has been confirmed. No claim of teacher approval. If there is no supervisor, seek another independent reviewer for the final test.

## One-page scientific story (hypothesis, not a result)

**Forschungsfrage:** Kann eine begrenzte, abhängigkeitssensitive Prüfung von Zwischenergebnissen in arbeitsteiligen KI-Systemen die Zahl falsch freigegebener Endergebnisse bei gleicher Anzahl von Prüfungen verringern?

**Motivation:** Lokale Beobachtungen aus dem Milo-Studio dienten als Ausgangspunkt; sie sind keine repräsentative Stichprobe. A public analogue is [Claude Code issue #94431](https://github.com/anthropics/claude-code/issues/94431), an individual user report of mismatched completion claims and checks. It is not independent confirmation, a prevalence estimate, or evidence of multi-agent cascade dynamics. MAST provides systematic research context (see prior-art note).

**Hypothese:** Bei festem Prüfbudget kann die richtige Wahl der zu prüfenden Knoten die Fehlerweitergabe verringern. *Ob* eine konkrete Methode gegenüber Risikoprüfung, später Prüfung und einschlägigen Verfahren besser ist, bleibt offen. The original product and revised conditional impact score do not outperform risk-only with local-consistency checks in the public development sweeps (see [impact study](../research/sentinel/IMPACT_STUDY.md)). Do not put an unearned result on the title page.

**Methode:** Gepaarte Fälle, identische Aufgaben und Prüfbedingungen, getrennte Auswertung von korrekten, falschen und blockierten Ergebnissen. Kosten zunächst als Zahl tatsächlich versuchter Prüfungen; kein Anspruch über Laufzeit oder Tokens.

**Ergebnis und Schlussfolgerung:** Erst nach unabhängigem Test ausfüllen. Report negative or mixed results; distinguish static search, simulation and actual AI evaluation.

## German final report: page budget

The [current official FAQ](https://www.jugend-forscht.de/teilnahme/wichtige-infos/faq/welche-formalen-vorgaben-muss-die-schriftliche-arbeit-erfuellen.html) specifies German, max 15 A4 pages including figures, tables and footnotes; separate front matter/overview/contents/acknowledgments/support declarations/references do not count under that FAQ; no appendix. Arial or Times New Roman at least 10 pt, at least 1.5 line spacing, margins 2.5 cm left/right/top, 2 cm bottom. Recheck for 2028. Target 14 body pages, one spare.

| Abschnitt | Seiten | Inhalt |
| -- | --: | -- |
| 1. Fragestellung und Motivation | 1 | Problem und präzise Hypothese |
| 2. Stand der Forschung | 1.5 | Nächste Vergleichsmethoden, offene Frage |
| 3. Modell und Gegenbeispiel | 2 | Definitionen, einfache Herleitung, Fehlschlag |
| 4. Material und Methode | 3 | Prüfbudget, Verifier, Testtrennung, Messgrößen |
| 5. Ergebnisse | 4 | Hauptvergleich, Konfidenzintervall, Übersicht und Abweichungen |
| 6. Diskussion und Grenzen | 2 | Nullresultat möglich, Übertragbarkeit, Kosten |
| 7. Fazit | 0.5 | Antwort auf die Frage |
| Reserve | 1 | Layout und notwendige Ergänzungen |

The exhibit should lead with two comparable DAGs and actual traces, identical input, fault, check budget and verifier. Show the real winner or tie. The six-node counterexample is a rehearsal for illustrating failure of the product rule; it is not evidence that Sentinel wins. Avoid cherry-picked examples as the only evidence.

## First 14 days after student begins

1. Day 1: mentor request and discuss AI use; start a dated research notebook. Days 1–3: personally read and summarize MAST, Spark to Fire, BRA-Audit, Airlock and CAVEAT (note preprint status and access limitations). Decide whether the research question needs reframing.
2. Days 4–7: draw three original DAGs, calculate intermediate ground truth, risk/reach scores and both outcomes by hand; find one additional counterexample without relying on the AI-authored example. Explain why checking the last node may or may not repair inherited errors.
3. Days 8–14: recreate a small checker in code the student understands, rerun the independent baseline scaffold, compare traces to their own answer keys, and document disagreements. Select a different research idea if prior art makes the original hypothesis unoriginal.
4. Every Friday: explain the week's result to a teacher, parent, or peer without notes; write what could not be explained and what to learn next. This is practice, not a claimed formal competition requirement.

## Split of work and evidence

The [official AI guidance](https://www.jugend-forscht.de/teilnehmen/vorbereitung-auf-den-wettbewerb/ki-nutzung/) permits disclosed AI assistance but not substitution of the student's contribution. It emphasizes the jury discussion and verifying generated claims.

| Contributor | Actual or planned work |
| -- | -- |
| ChatGPT/Codex (actual) | Proposed scope; researched sources; coded v1 lab, simple candidate, local checker, exact static reference and tests; implemented conditional impact forecasts and four mechanism stress families; implemented the adaptive verification simulator, budget reservation policy and finite-world exact reference; implemented multiple model hypotheses, conditional Bayesian feedback, minimax/mixture policies and correlated/switching stress tests; ran public development experiments (including null and shifted-model losses); drafted protocol. |
| Student (pending) | Read and evaluate papers; derive original examples, hypotheses and comparison; understand and independently test code; collect and interpret evidence; write own report and explain it in German. |
| Independent mentor (pending) | Review question and derivation; oversee data separation, keep final templates/seeds private before execution and challenge the interpretation. |

Keep a dated log with columns date, question, student derivation/action, AI name and specific assistance, files/commit, verification, actual result, open problem. Acknowledge actual assistance, do not attribute code or findings to the student without evidence. The student and mentor freeze the primary outcome, comparator, units, sample plan and minimally meaningful effect before testing unseen families. A 10 percentage point target might guide planning but is not a result or guarantee. Never tune on the final set.

## Prior-art decision log

See [research proposal](RESEARCH_SENTINEL_PROPOSAL.md), [allocation study](../research/sentinel/ALLOCATION_STUDY.md), and [impact study](../research/sentinel/IMPACT_STUDY.md). Treat the current candidate as a baseline hypothesis. A literature overlap or null result is information, not something to conceal.


Milestone 4: read the [decision laboratory](../research/sentinel/decision/README.md). Independently explain the Bayes update, the reservation recurrence and where its additive assumptions fail; manually derive one new finite-world example. Compare equal credit caps and actual spend separately. Describe the signal-shift failure before developing a new hypothesis; do not present the AI-authored policy or public experiment as original student results.

Milestone 5: read the [uncertainty laboratory](../research/sentinel/uncertainty/README.md). Independently calculate a posterior from two flags and a checker verdict, then construct a two-hypothesis regret matrix. Explain why the two continuation values assume known models, and why stronger correct completion does not necessarily mean fewer wrong releases. The seven-cell grid repeats the same base tasks; do not treat it as an independent test. Derive and precommit a student-owned primary comparison and held-out task design before any further candidate tuning.
