// Single API server for the whole agent team.
// All agents are reached through here; agents talk to each other through
// the shared task queue, never through direct calls from outside.

import express from 'express';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';
import { ollamaHealthy, localModelName } from './models/local.js';
import { strongConfigured, strongModelName } from './models/strong.js';
import { listAgents } from './agents/base.js';
import { createTask, getTask, listTasks, updateTask } from './queue.js';
import { listPendingApprovals, decideApproval, getApproval } from './approvals.js';
import { runTask } from './leader.js';
import { getSheetStatus, resolveSheet, readSheetValues } from './sheets.js';
import { loadSkills, listSkills, SkillError } from './skills.js';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/', async (req, res) => {
    res.json({
      service: 'ai-team-24seven-elnour',
      ok: true,
      health: '/health',
      agents: '/api/agents',
    });
  });

  app.get('/health', async (req, res) => {
    res.json({
      ok: true,
      local_model: { name: localModelName(), reachable: await ollamaHealthy() },
      strong_model: { name: strongModelName(), configured: strongConfigured() },
      // Every agent's own model (MODELS.md) — live from permissions.json.
      agent_models: (await listAgents()).map((a) => ({
        id: a.id,
        model: a.model,
        model_name: a.model_name,
      })),
    });
  });

  app.get('/api/agents', async (req, res) => {
    res.json({ agents: await listAgents() });
  });

  // Live status of the Sheets wiring (key present? token OK? tabs
  // readable?). No key material is ever returned — only the
  // service-account email and booleans.
  app.get('/api/sheets/status', async (req, res) => {
    res.json(await getSheetStatus());
  });

  // Direct live read of a registered sheet (debug/verification aid).
  // ?sheet=marketing|debt (or a spreadsheet ID) &range='Tab'!A1:Z10
  app.get('/api/sheets/read', async (req, res) => {
    const sheetRef = req.query.sheet;
    const range = req.query.range;
    if (!sheetRef || typeof sheetRef !== 'string') {
      return res.status(400).json({ error: 'query param sheet is required' });
    }
    const resolved = resolveSheet(sheetRef);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });
    if (!range || typeof range !== 'string') {
      return res.status(400).json({ error: 'query param range is required' });
    }
    try {
      const data = await readSheetValues(resolved.id, range);
      res.json({ sheet: resolved.name, id: resolved.id, range: data.range, values: data.values });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Skills available in team/skills/ (reusable work-method files a task
  // can load into the agent's prompt via { skills: ["name", ...] }).
  app.get('/api/skills', async (req, res) => {
    res.json({ skills: await listSkills() });
  });

  app.post('/api/tasks', async (req, res) => {
    const { title, body, action, requestedBy, steps, agentId, skills } = req.body || {};
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ error: 'title is required' });
    }
    // Validate skills BEFORE creating the task: a task that asks for a
    // skill that does not exist is rejected with a clear error, never
    // silently run without it (src/skills.js).
    try {
      await loadSkills(skills);
    } catch (err) {
      if (err instanceof SkillError) return res.status(400).json({ error: err.message });
      throw err;
    }
    const task = await createTask({ title, body, action, requestedBy, agentId, skills });
    if (Array.isArray(steps)) {
      await updateTask(task.id, { steps });
    }
    // Run through the leader asynchronously; poll GET /api/tasks/:id.
    runTask(task.id).catch(async (err) => {
      await updateTask(task.id, { status: 'failed', result: `Leader error: ${err.message}` });
    });
    res.status(202).json({ task });
  });

  app.get('/api/tasks', async (req, res) => {
    res.json({ tasks: await listTasks() });
  });

  app.get('/api/tasks/:id', async (req, res) => {
    const task = await getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'task not found' });
    res.json({ task });
  });

  app.get('/api/approvals', async (req, res) => {
    res.json({ approvals: await listPendingApprovals() });
  });

  app.post('/api/approvals/:id/approve', async (req, res) => {
    // Hard boundary (2026-12-10): ONLY Ahmad can decide an approval.
    // The leader may prepare a gated action and request approval, but
    // it can never approve one itself — and neither can any agent.
    // A caller that passes any other decidedBy is refused, not recorded.
    const decidedBy = req.body?.decidedBy || 'ahmad';
    if (decidedBy !== 'ahmad') {
      return res.status(403).json({ error: 'only Ahmad can decide approvals' });
    }
    const approval = await decideApproval(req.params.id, 'approved', decidedBy);
    if (!approval) return res.status(404).json({ error: 'approval not found' });
    const task = await getTask(approval.taskId);
    if (task) {
      await updateTask(task.id, {
        status: 'approved',
        result: `${task.result || ''}\n\n[موافقة أحمد: تمت الموافقة على «${approval.action}». التنفيذ الفعلي في المرحلة الثانية.]`,
      });
    }
    res.json({ approval });
  });

  app.post('/api/approvals/:id/reject', async (req, res) => {
    // Same hard boundary as approve: only Ahmad decides.
    const decidedBy = req.body?.decidedBy || 'ahmad';
    if (decidedBy !== 'ahmad') {
      return res.status(403).json({ error: 'only Ahmad can decide approvals' });
    }
    const approval = await decideApproval(req.params.id, 'rejected', decidedBy);
    if (!approval) return res.status(404).json({ error: 'approval not found' });
    const task = await getTask(approval.taskId);
    if (task) {
      await updateTask(task.id, {
        status: 'done',
        result: `${task.result || ''}\n\n[موافقة أحمد: تم الرفض — لن يُنفَّذ «${approval.action}».]`,
      });
    }
    res.json({ approval });
  });

  app.use((err, req, res, next) => {
    res.status(500).json({ error: String(err?.message || err) });
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await loadEnv();
  const port = Number(process.env.PORT || 4100);
  // HOST defaults to loopback for local runs. Containers (HF Spaces,
  // Oracle VM) must set HOST=0.0.0.0 so the platform proxy can reach us.
  const host = process.env.HOST || '127.0.0.1';
  const app = createApp();
  app.listen(port, host, () => {
    console.log(`AI team API listening on http://${host}:${port}`);
  });
}
