// Explicit, offline, stdout-only.
import { runStudy, demonstrateCounterexample } from './study.mjs';
try {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--counterexample') {
    process.stdout.write(JSON.stringify(demonstrateCounterexample(), null, 2) + '\n');
  } else {
    const options = {};
    for (let i = 0; i < argv.length; i += 2) {
      const key = argv[i].slice(2), value = argv[i+1];
      if (!/^--(seed|tasks|budget|validator|schedule)$/.test(argv[i]) || value === undefined || key in options)
        throw new Error('Invalid or repeated option');
      if (['tasks','budget'].includes(key) && !/^[0-9]{1,3}$/.test(value)) throw new Error('Invalid number');
      options[key] = ['tasks','budget'].includes(key) ? Number(value) : value;
    }
    process.stdout.write(JSON.stringify(runStudy(options), null, 2) + '\n');
  }
} catch (error) { console.error('Sentinel allocation study: ' + error.message); process.exitCode = 1; }
