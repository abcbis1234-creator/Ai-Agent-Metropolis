// Short CI gate: grader control sensitivity, independent of model accuracy.
// The real runtime artifact positive/negative controls live in node:test.
import { auditGroundTruth } from '../lib/evaluation/ground-truth.mjs';
try {
  const audit = await auditGroundTruth();
  console.log(`GROUND-TRUTH GRADER AUDIT: ${audit.passed}/${audit.total} controls passed (not candidate competence)`);
  for (const failed of audit.checks.filter((c) => !c.passed)) console.error(`${failed.fixtureId}: ${failed.control}`);
  if (audit.passed !== audit.total) process.exitCode = 1;
} catch (error) {
  console.error('GROUND-TRUTH GRADER AUDIT FAILED:', error.message);
  process.exitCode = 1;
}
