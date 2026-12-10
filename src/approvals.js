// Approval gate — pending-approval state, modelled on the Elnour bot's
// /api/pending. NOTHING gated executes until Ahmad approves it here.

import { promises as fs } from 'node:fs';
import { dataDir, dataFile } from './dataDir.js';
import { withLock } from './fileLock.js';

// Resolved LAZILY per call, not at import time: server.js loads .env
// (loadEnv) only after imports are evaluated, so a DATA_DIR set in
// .env would be silently ignored by a module-level constant.
const dir = () => dataDir();
const file = () => dataFile('approvals.json');

async function readAll() {
  try {
    const raw = await fs.readFile(file(), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAll(items) {
  await fs.mkdir(dir(), { recursive: true });
  // Atomic write: a kill mid-write must never leave a truncated file
  // (see queue.js — a truncated tasks.json was observed on 2026-12-07
  // after a SIGTERM during a write). Write temp, then rename.
  // Unique temp name per write (see queue.js): concurrent writers
  // must not share one tmp file. A kill can leave an orphaned
  // *.tmp behind; those are git-ignored and harmless.
  const tmp = `${file()}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(items, null, 2), 'utf8');
  await fs.rename(tmp, file());
}

function newId() {
  return `appr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Gated actions — these NEVER execute without an approval record. */
export const GATED_ACTIONS = ['publish', 'send', 'book', 'change_budget'];

export function isGatedAction(action) {
  return GATED_ACTIONS.includes(action);
}

export async function createApproval({ taskId, agentId, action, detail }) {
  // Same read-modify-write race as queue.js (see src/fileLock.js):
  // two overlapping creates read the same snapshot and one approval
  // record is silently lost. Whole cycle inside the lock.
  return withLock(async () => {
    const items = await readAll();
    const now = new Date().toISOString();
    const approval = {
      id: newId(),
      taskId,
      agentId,
      action,
      detail: detail || '',
      status: 'pending',
      decidedBy: null,
      createdAt: now,
      decidedAt: null,
    };
    items.push(approval);
    await writeAll(items);
    return approval;
  });
}

export async function getApproval(id) {
  const items = await readAll();
  return items.find((a) => a.id === id) || null;
}

export async function listPendingApprovals() {
  const items = await readAll();
  return items.filter((a) => a.status === 'pending').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function decideApproval(id, decision, decidedBy = 'ahmad') {
  if (!['approved', 'rejected'].includes(decision)) {
    throw new Error(`Unknown decision: ${decision}`);
  }
  return withLock(async () => {
    const items = await readAll();
    const approval = items.find((a) => a.id === id);
    if (!approval) return null;
    if (approval.status !== 'pending') return approval; // already decided
    approval.status = decision;
    approval.decidedBy = decidedBy;
    approval.decidedAt = new Date().toISOString();
    await writeAll(items);
    return approval;
  });
}
