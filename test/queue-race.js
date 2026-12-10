// Concurrency test for the shared task queue (and approval gate).
// Proves concurrent read-modify-write operations are not lost.
//
// The bug: createTask/updateTask/appendHistory (and createApproval/
// decideApproval) did readAll() -> mutate -> writeAll() with no lock,
// so two overlapping calls both read the same snapshot and the second
// write silently dropped the first call's change. With the fix, every
// read-modify-write runs inside a single in-process mutex (see
// src/fileLock.js), so nothing is lost.
//
// Run: DATA_DIR is set here to a fresh temp dir — never touches the
// live data. No model, no network, no server needed.
//   node test/queue-race.js
// Exit 0 = all assertions passed, 1 = task loss reproduced.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-team-queue-race-'));
process.env.DATA_DIR = tmpDir;

const { createTask, listTasks, updateTask, appendHistory } = await import('../src/queue.js');
const { createApproval, listPendingApprovals } = await import('../src/approvals.js');

let failed = 0;
function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`PASS  ${name} (${actual})`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name} — got ${actual}, expected ${expected}`);
  }
}

// 1. Concurrent enqueues: 100 createTask calls at once.
const N = 100;
const created = await Promise.all(
  Array.from({ length: N }, (_, i) => createTask({ title: `race task ${i}` })),
);
const listed = await listTasks();
check('concurrent createTask: all tasks persisted', listed.length, N);
check(
  'concurrent createTask: all ids unique',
  new Set(created.map((t) => t.id)).size,
  N,
);

// 2. Concurrent updates to ONE task: 50 appendHistory + 50 updateTask.
// Each updateTask writes a distinct marker field; appendHistory appends
// a distinct entry. If the lock is missing, interleaved read/write
// cycles drop most of them.
const target = created[0];
await Promise.all([
  ...Array.from({ length: 50 }, (_, i) => appendHistory(target.id, { note: `history ${i}` })),
  ...Array.from({ length: 50 }, (_, i) => updateTask(target.id, { [`marker_${i}`]: i })),
]);
const after = (await listTasks()).find((t) => t.id === target.id);
if (!after) {
  failed += 1;
  console.log('FAIL  concurrent appendHistory/updateTask — target task itself was lost');
} else {
  check('concurrent appendHistory: all entries kept', after.history.length, 50);
  const markersKept = Array.from({ length: 50 }, (_, i) => after[`marker_${i}`] === i).filter(Boolean).length;
  check('concurrent updateTask: all markers kept', markersKept, 50);
}

// 3. Concurrent approvals: 50 createApproval calls at once.
await Promise.all(
  Array.from({ length: 50 }, (_, i) =>
    createApproval({ taskId: target.id, agentId: 'ops-bookings', action: 'publish', detail: `appr ${i}` }),
  ),
);
const pending = await listPendingApprovals();
check('concurrent createApproval: all approvals persisted', pending.length, 50);

await fs.rm(tmpDir, { recursive: true, force: true });
if (failed > 0) {
  console.log(`\n${failed} check(s) FAILED — concurrent writes are being lost`);
  process.exit(1);
}
console.log('\nAll queue-race checks passed — no concurrent writes lost');
