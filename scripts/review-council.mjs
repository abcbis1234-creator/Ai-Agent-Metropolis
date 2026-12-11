// Run the Metropolis Review Council against this repository (deterministic,
// offline) and print a prioritised, evidence-backed report.
//
//   node scripts/review-council.mjs [--json] [--root <dir>]
import { ReviewCouncil } from '../lib/review-council.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const rootIdx = args.indexOf('--root');
const root = rootIdx >= 0 ? args[rootIdx + 1] : process.cwd();

const council = new ReviewCouncil({ root });
const report = await council.report();

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('# Metropolis Review Council — prioritised report\n');
  console.log(`> ${report.rule}\n> ${report.disclaimer}\n`);
  console.log(`Task completion (simulated): ${(report.metrics.taskCompletionRate * 100).toFixed(1)}% of ${report.metrics.tasksAttempted} customer-tasks · findings: ${report.metrics.findingsAccepted} accepted, ${report.duplicatesRemoved} duplicates removed\n`);
  console.log(report.markdown || 'No findings. Every probed task passed for every simulated customer.');
}
