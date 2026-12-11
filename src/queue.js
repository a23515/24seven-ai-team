// Shared task queue — JSON-file backed (same pattern as the Elnour bot's
// file fallback). Statuses: queued -> routed -> running -> done | failed,
// or awaiting_approval when the approval gate parks a task.

import { promises as fs } from 'node:fs';
import { dataDir, dataFile } from './dataDir.js';
import { withLock } from './fileLock.js';

// Resolved LAZILY per call, not at import time: server.js loads .env
// (loadEnv) only after imports are evaluated, so a DATA_DIR set in
// .env would be silently ignored by a module-level constant.
const dir = () => dataDir();
const file = () => dataFile('tasks.json');

async function readAll() {
  try {
    const raw = await fs.readFile(file(), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAll(tasks) {
  await fs.mkdir(dir(), { recursive: true });
  // Atomic write: a kill mid-write must never leave a truncated file
  // (a truncated tasks.json was observed on 2026-12-07 after a SIGTERM
  // during a write). Write temp, then rename into place.
  // Unique temp name per write: the server runs tasks asynchronously
  // (POST /api/tasks returns 202 and runTask continues in the
  // background), so two writes can overlap — a shared tmp name would
  // let one rename steal the other's file (ENOENT) or silently drop
  // an update. A kill can still leave one orphaned *.tmp behind;
  // those are git-ignored and harmless.
  const tmp = `${file()}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(tasks, null, 2), 'utf8');
  await fs.rename(tmp, file());
}

function newId() {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function createTask({ title, body, action = 'ask', requestedBy = 'ahmad', agentId = null, parentId = null, skills = [] }) {
  // Whole read-modify-write inside the lock: without it, two
  // overlapping creates both read the same snapshot and the second
  // write drops the first task (100 concurrent creates kept 1).
  return withLock(async () => {
    const tasks = await readAll();
    const now = new Date().toISOString();
    const task = {
      id: newId(),
      title,
      body: body || '',
      action,
      requestedBy,
      agentId,
      parentId,
      // Skills requested for this task (names in team/skills/) and the
      // audit of what was actually loaded at run time (name+hash+mtime
      // per skill, src/skills.js) — null until the task runs.
      skills: Array.isArray(skills) ? skills : [],
      loadedSkills: null,
      status: 'queued',
      result: null,
      approvalId: null,
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    tasks.push(task);
    await writeAll(tasks);
    return task;
  });
}

export async function getTask(id) {
  const tasks = await readAll();
  return tasks.find((t) => t.id === id) || null;
}

export async function listTasks() {
  const tasks = await readAll();
  return tasks.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function updateTask(id, patch) {
  return withLock(async () => {
    const tasks = await readAll();
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    Object.assign(task, patch, { updatedAt: new Date().toISOString() });
    await writeAll(tasks);
    return task;
  });
}

export async function appendHistory(id, entry) {
  // Read + append + write inside ONE lock acquisition: doing getTask
  // then updateTask as two separate locked calls would still let a
  // concurrent update slip between them and drop a history entry.
  return withLock(async () => {
    const tasks = await readAll();
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    task.history.push({ at: new Date().toISOString(), ...entry });
    task.updatedAt = new Date().toISOString();
    await writeAll(tasks);
    return task;
  });
}
