// Live test for src/sheets.js — run ON the server only, where the
// service-account key is mounted (GOOGLE_SERVICE_ACCOUNT_KEY_PATH).
// Prints status, tabs, row counts and the first rows of each default
// range. NEVER prints key material (only the service-account email).
// Usage on the server:  node test/sheets-live.js

import { getSheetStatus, readRegisteredSheet, SHEET_REGISTRY } from '../src/sheets.js';
import { loadEnv } from '../src/env.js';

await loadEnv();

const status = await getSheetStatus();
console.log('STATUS:', JSON.stringify(status, null, 2));
if (!status.live) {
  console.log('LIVE READ NOT AVAILABLE — see error above.');
  process.exit(1);
}

let failed = 0;
for (const key of Object.keys(SHEET_REGISTRY)) {
  const results = await readRegisteredSheet(key);
  for (const r of results) {
    console.log(`--- ${r.sheet} | ${r.range} | ok=${r.ok} rows=${r.rows ?? 0}${r.error ? ` ERROR: ${r.error}` : ''}`);
    if (!r.ok) failed += 1;
    (r.values || []).slice(0, 3).forEach((row) => console.log(`    ${row.join(' | ')}`));
  }
}
console.log(failed ? `RESULT: ${failed} range(s) FAILED` : 'RESULT: all default ranges read live.');
process.exit(failed ? 1 : 0);
