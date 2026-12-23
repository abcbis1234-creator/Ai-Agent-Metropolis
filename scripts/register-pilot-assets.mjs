import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { EXTERNAL_ASSETS, unapprovedAssets, allCleared } from '../lib/studio/asset-manifest.mjs';
import { CreditsLedger, makeCreditsLedger, DEFAULT_CREDITS_PATH } from '../lib/studio/credits.mjs';

const ledger = new CreditsLedger();

for (const asset of Object.values(EXTERNAL_ASSETS)) {
  ledger.addAsset({
    id: asset.id,
    source: asset.source,
    license: asset.license,
    version: asset.version,
    evidenceId: asset.evidenceId,
    permittedUses: asset.permittedUses,
    creditText: asset.creditText,
    url: asset.path,
    rights: asset.rights,
  });
}

const entry = {
  version: 'credits-v1',
  timestamp: new Date().toISOString(),
  assets: ledger.assets,
  releaseBlocked: !ledger.canRelease(),
  unapprovedAssets: ledger.unapprovedAssets().map((a) => a.id),
};

const outDir = join(process.cwd(), 'data');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'credits-pilot.jsonl'), JSON.stringify(entry) + '\n');

console.log('Registered assets:', ledger.assets.length);
console.log('Unapproved:', ledger.unapprovedAssets().length);
console.log('All cleared:', allCleared());
console.log('Release blocked:', !ledger.canRelease());
console.log('Wrote', join(outDir, 'credits-pilot.jsonl'));
