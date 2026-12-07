// Ops & bookings agent (24Seven). Local model.
// Works from the verified campaign/bookings snapshot (data/campaign-dec-2026.json).
// Live Google Sheet reads are stage 2 (needs a service-account credential);
// the snapshot is the real data, read from the sheet on 2026-12-07 04:13 EET.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent } from './base.js';
import { dataFile } from '../dataDir.js';

export async function loadCampaignData() {
  // Resolved at call time, not import time: server.js loads .env only
  // after imports are evaluated. Try DATA_DIR first, then fall back to
  // the snapshot shipped in team/data/ — the old hardcoded path was
  // relative to src/agents/ (= team/data/), and the goal data/ fallback
  // in dataDir.js does NOT contain the snapshot.
  try {
    return JSON.parse(await fs.readFile(dataFile('campaign-dec-2026.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const shipped = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'campaign-dec-2026.json',
    );
    return JSON.parse(await fs.readFile(shipped, 'utf8'));
  }
}

export function sheetStatus() {
  return {
    live: false,
    reason: 'No Google Sheets credential in this environment (stage 2). Using the verified snapshot from data/campaign-dec-2026.json, read from the «ماركتنجى» sheet on 2026-12-07 04:13 EET.',
    sheetId: '1rQL909WdpZaGZ85C09WD3ICCS_Q4tq-Y55YvjN6kyPo',
  };
}

export async function runOpsTask(task) {
  const data = await loadCampaignData();
  const context = [
    'بيانات حقيقية موثقة (لقطة من شيت «ماركتنجى» وحملة ديسمبر):',
    JSON.stringify(data, null, 2),
    'استخدم هذه الأرقام فقط. إن سُئلت عن رقم غير موجود هنا، قل إنه غير متوفر في اللقطة ولا تخترعه.',
  ].join('\n');
  return runAgent('ops-bookings', task, context);
}
