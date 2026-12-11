// Ops & bookings agent (24Seven). Local model.
// PRIMARY SOURCE is now the LIVE «ماركتنجى» sheet, read through the
// service account (src/sheets.js) — the Dec 7 snapshot below is only a
// fallback, clearly labelled with its date, used when the live read
// fails. It is never presented as current data.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent } from './base.js';
import { dataFile } from '../dataDir.js';
import { readRegisteredSheet, formatSheetResults, getSheetStatus } from '../sheets.js';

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

/** Live status of the Sheets wiring (key present? token OK? tabs readable?). */
export async function sheetStatus() {
  const status = await getSheetStatus();
  return {
    live: status.live,
    reason: status.live
      ? 'Live Google Sheets reads via the read-only service account (src/sheets.js).'
      : `Live read unavailable (${status.error || 'unknown'}). Using the labelled Dec 7 snapshot as fallback only.`,
    sheetId: '1rQL909WdpZaGZ85C09WD3ICCS_Q4tq-Y55YvjN6kyPo',
    key_email: status.key_email,
  };
}

export async function runOpsTask(task, extraContext = '', skillsContext = '') {
  const liveResults = await readRegisteredSheet('marketing');
  const liveOk = liveResults.length > 0 && liveResults.every((r) => r.ok);
  let context;
  if (liveOk) {
    context = [
      'بيانات حية من شيت «ماركتنجى» (قراءة مباشرة الآن عبر حساب الخدمة):',
      formatSheetResults(liveResults),
      'استخدم هذه الأرقام فقط. إن سُئلت عن رقم غير موجود هنا، قل إنه غير متوفر في الشيت ولا تخترعه.',
    ].join('\n');
  } else {
    // Honest fallback: say the live read failed, and label the old
    // snapshot with its date so the agent never presents it as current.
    const data = await loadCampaignData();
    const failures = liveResults.filter((r) => !r.ok).map((r) => `${r.range}: ${r.error}`).join('؛ ');
    context = [
      `تعذّرت القراءة الحية من شيت «ماركتنجى» الآن (${failures || 'unknown error'}) — قل صراحة إن البيانات الحية غير متوفرة.`,
      'ما يلي لقطة قديمة من 2026-12-07 04:13 EET، للاسترشاد فقط — لا تعرض أرقامها كأنها حالية:',
      JSON.stringify(data, null, 2),
    ].join('\n');
  }
  return runAgent('ops-bookings', task, [context, extraContext].filter(Boolean).join('\n\n'), skillsContext);
}
