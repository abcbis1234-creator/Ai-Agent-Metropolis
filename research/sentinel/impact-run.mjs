// Explicit, offline, stdout-only.
import { runImpactStudy } from './impact-study.mjs';
try {
  const argv = process.argv.slice(2);
  {
    const options = {};
    for (let i = 0; i < argv.length; i += 2) {
      const key = argv[i].slice(2), value = argv[i+1];
      if (!/^--(suite|seed|tasks|budget|validator|schedule)$/.test(argv[i]) || value === undefined || key in options)
        throw new Error('Invalid or repeated option');
      if (['tasks','budget'].includes(key) && !/^[0-9]{1,3}$/.test(value)) throw new Error('Invalid number');
      options[key] = ['tasks','budget'].includes(key) ? Number(value) : value;
    }
    process.stdout.write(JSON.stringify(runImpactStudy(options), null, 2) + '\n');
  }
} catch (error) { console.error('Sentinel impact study: ' + error.message); process.exitCode = 1; }
