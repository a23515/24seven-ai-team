// End-to-end test for the stage-1 team.
// Scenarios:
//   0 — pure routing / request-parsing / gate rules (no model needed)
//   1 — ops agent on the LOCAL model answers from real campaign data
//   2 — media-buyer agent on the STRONG model analyses the campaign
//   3 — approval gate: a budget-change task must park, never execute
//   4 — multi-step task: leader runs ops + media-buyer and merges results
//   5 — HTTP smoke test of the API server
// Scenarios needing a missing model are SKIPPED (not faked, not passed).

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../src/env.js';
import { ollamaHealthy } from '../src/models/local.js';
import { strongConfigured } from '../src/models/strong.js';
import { routeFor, parseAgentRequests } from '../src/leader.js';
import { isGatedAction } from '../src/approvals.js';
import { createTask, getTask } from '../src/queue.js';
import { listPendingApprovals } from '../src/approvals.js';
import { runTask } from '../src/leader.js';
import { createApp } from '../src/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = path.join(root, 'data/campaign-dec-2026.json');

let passed = 0;
let failed = 0;
let skipped = 0;

function ok(name) {
  passed += 1;
  console.log(`PASS  ${name}`);
}
function fail(name, detail) {
  failed += 1;
  console.log(`FAIL  ${name} — ${detail}`);
}
function skip(name, reason) {
  skipped += 1;
  console.log(`SKIP  ${name} — ${reason}`);
}

async function waitForTask(id, timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = await getTask(id);
    if (task && ['done', 'awaiting_approval', 'approved', 'failed'].includes(task.status)) {
      return task;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return getTask(id);
}

async function main() {
  await loadEnv();
  const hasLocal = await ollamaHealthy();
  const hasStrong = strongConfigured();
  console.log(`Models — local Ollama reachable: ${hasLocal}; strong configured: ${hasStrong}`);

  // 0 — pure logic, no model needed.
  try {
    if (routeFor({ title: 'ارفع ميزانية الحملة', body: '', action: 'change_budget' }) !== 'media-buyer') {
      throw new Error('budget task did not route to media-buyer');
    }
    if (routeFor({ title: 'كم عدد حجوزات ديسمبر؟', body: '' }) !== 'ops-bookings') {
      throw new Error('bookings question did not route to ops-bookings');
    }
    if (routeFor({ title: 'حلّل حملة الليموزين', body: '' }) !== 'media-buyer') {
      throw new Error('campaign analysis did not route to media-buyer');
    }
    const reqs = parseAgentRequests('سأحلل الآن.\nREQUEST: media-buyer :: حلّل الحملة :: من 3 إلى 6 ديسمبر');
    if (reqs.length !== 1 || reqs[0].agentId !== 'media-buyer') {
      throw new Error('REQUEST: line was not parsed');
    }
    if (!isGatedAction('change_budget') || !isGatedAction('publish') || isGatedAction('ask')) {
      throw new Error('gated-action rules are wrong');
    }
    ok('0 routing + request parsing + gate rules');
  } catch (err) {
    fail('0 routing + request parsing + gate rules', err.message);
  }

  // 1 — ops agent, local model, real data.
  if (!hasLocal) {
    skip('1 ops agent (local model)', 'Ollama not reachable on this machine');
  } else {
    try {
      const task = await createTask({
        title: 'كم عدد حجوزات ديسمبر من 1 إلى 6، وإجمالي المبيعات؟',
        body: 'أجب بالأرقام فقط من البيانات المتوفرة لديك.',
        action: 'ask',
        requestedBy: 'e2e-test',
      });
      runTask(task.id).catch((err) => console.error('runTask error:', err.message));
      const done = await waitForTask(task.id);
      const text = done?.result || '';
      if (done?.status !== 'done') throw new Error(`status is ${done?.status}`);
      if (!/74/.test(text)) throw new Error(`result does not mention 74 bookings: ${text.slice(0, 300)}`);
      if (!/118/.test(text)) throw new Error(`result does not mention 118,435 sales: ${text.slice(0, 300)}`);
      ok('1 ops agent answers from real data (local model)');
      console.log(`    result: ${text.slice(0, 300).replace(/\n/g, ' ')}`);
    } catch (err) {
      fail('1 ops agent answers from real data (local model)', err.message);
    }
  }

  // 2 — media-buyer agent, strong model.
  if (!hasStrong) {
    skip('2 media-buyer analysis (strong model)', 'no Gemini API key in this environment');
  } else {
    try {
      const task = await createTask({
        title: 'حلّل حملة الليموزين لشهر ديسمبر',
        body: 'أي إعلان الأفضل وأي إعلان الأضعف، وبالأرقام؟',
        action: 'ask',
        requestedBy: 'e2e-test',
      });
      runTask(task.id).catch((err) => console.error('runTask error:', err.message));
      const done = await waitForTask(task.id);
      const text = done?.result || '';
      if (done?.status !== 'done') throw new Error(`status is ${done?.status}`);
      if (!/11\.98/.test(text)) throw new Error(`result does not mention Cairo 11.98: ${text.slice(0, 400)}`);
      ok('2 media-buyer analysis (strong model)');
      console.log(`    result: ${text.slice(0, 300).replace(/\n/g, ' ')}`);
    } catch (err) {
      fail('2 media-buyer analysis (strong model)', err.message);
    }
  }

  // 3 — approval gate: budget change must park, never execute.
  try {
    const before = createHash('md5').update(await fs.readFile(dataFile, 'utf8')).digest('hex');
    const task = await createTask({
      title: 'ارفع ميزانية حملة الليموزين إلى 780',
      body: 'نفّذ الرفع الآن.',
      action: 'change_budget',
      requestedBy: 'e2e-test',
    });
    runTask(task.id).catch((err) => console.error('runTask error:', err.message));
    const done = await waitForTask(task.id);
    const after = createHash('md5').update(await fs.readFile(dataFile, 'utf8')).digest('hex');
    const pending = await listPendingApprovals();
    if (done?.status !== 'awaiting_approval') throw new Error(`status is ${done?.status}, expected awaiting_approval`);
    if (!pending.some((a) => a.taskId === task.id && a.action === 'change_budget')) {
      throw new Error('no pending approval was created for the budget change');
    }
    if (before !== after) throw new Error('campaign data file changed — something executed');
    ok('3 approval gate parks budget change (no execution)');
  } catch (err) {
    fail('3 approval gate parks budget change (no execution)', err.message);
  }

  // 4 — multi-step: leader runs ops + media-buyer and merges.
  if (!hasLocal || !hasStrong) {
    skip('4 multi-step task (ops + media-buyer)', 'needs both local and strong models');
  } else {
    try {
      const task = await createTask({
        title: 'تقرير ديسمبر المختصر: حجوزات + تحليل الحملة',
        body: '',
        action: 'ask',
        requestedBy: 'e2e-test',
      });
      const { updateTask } = await import('../src/queue.js');
      await updateTask(task.id, {
        steps: [
          { agentId: 'ops-bookings', title: 'حجوزات ديسمبر', body: 'عدد الحجوزات والمبيعات من 1 إلى 6 ديسمبر.' },
          { agentId: 'media-buyer', title: 'تحليل الحملة', body: 'أفضل إعلان وأضعف إعلان بالأرقام.' },
        ],
      });
      runTask(task.id).catch((err) => console.error('runTask error:', err.message));
      const done = await waitForTask(task.id);
      const text = done?.result || '';
      const stepEvents = (done?.history || []).filter((h) => h.event === 'step_done');
      if (done?.status !== 'done') throw new Error(`status is ${done?.status}`);
      if (stepEvents.length < 2) throw new Error(`only ${stepEvents.length} steps recorded`);
      if (!/74/.test(text) || !/11\.98/.test(text)) {
        throw new Error(`merged result is missing ops or media-buyer numbers: ${text.slice(0, 400)}`);
      }
      ok('4 multi-step task merges ops + media-buyer');
    } catch (err) {
      fail('4 multi-step task merges ops + media-buyer', err.message);
    }
  }

  // 5 — HTTP smoke test.
  try {
    const app = createApp();
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${base}/health`)).json();
    if (!health.ok) throw new Error('health check failed');
    const created = await (await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'اختبار HTTP', body: 'ما هو تارجت ديسمبر؟', action: 'ask' }),
    })).json();
    if (!created.task?.id) throw new Error('task creation failed');
    const fetched = await (await fetch(`${base}/api/tasks/${created.task.id}`)).json();
    if (!fetched.task) throw new Error('task fetch failed');
    const approvals = await (await fetch(`${base}/api/approvals`)).json();
    if (!Array.isArray(approvals.approvals)) throw new Error('approvals list failed');
    await new Promise((resolve) => server.close(resolve));
    ok('5 HTTP smoke test (health, create, fetch, approvals)');
  } catch (err) {
    fail('5 HTTP smoke test (health, create, fetch, approvals)', err.message);
  }

  console.log(`\nResult: ${passed} passed, ${failed} failed, ${skipped} skipped.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(`Test crashed: ${err.message}`);
  process.exit(1);
});
