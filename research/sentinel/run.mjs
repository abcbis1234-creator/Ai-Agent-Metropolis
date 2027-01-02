// Local stdout-only CLI. No automatic files, providers, installs or remote effects.
import { runDevelopment, DEFAULT_SEED } from './development.mjs';

function main(argv) {
  const options = { seed: DEFAULT_SEED, tasks: 36, budget: 2, traces: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (seen.has(name)) throw new Error('Repeated option: ' + name);
    seen.add(name);
    if (name === '--traces') { options.traces = true; continue; }
    if (!['--seed', '--tasks', '--budget'].includes(name) || i + 1 === argv.length) throw new Error('Unknown or incomplete option: ' + name);
    const value = argv[++i];
    if (name === '--seed') options.seed = value;
    else {
      if (!/^[0-9]{1,3}$/.test(value)) throw new Error('Invalid numeric option');
      options[name.slice(2)] = Number(value);
    }
  }
  process.stdout.write(JSON.stringify(runDevelopment(options), null, 2) + '\n');
}
try { main(process.argv.slice(2)); }
catch (error) { console.error('Sentinel development lab: ' + error.message); process.exitCode = 1; }
