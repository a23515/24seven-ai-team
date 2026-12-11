// Leader agent (المنسّق العام) — LangGraph orchestration.
// Graph: intake -> route -> agent -> gate -> END
// The leader routes every task to one agent, runs multi-step tasks
// (task.steps) in order, and parses REQUEST: lines so agents can ask
// other agents for work through the shared queue. The gate node parks
// any gated action (publish/send/book/change_budget) in pending approval.

import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { getTask, createTask, updateTask, appendHistory } from './queue.js';
import { createApproval, isGatedAction } from './approvals.js';
import { runAgent, loadAgent } from './agents/base.js';
import { runOpsTask } from './agents/ops.js';
import { runMediaBuyerTask } from './agents/mediaBuyer.js';
import {
  executeSheetRequests,
  executeWriteRequests,
  formatSheetResults,
  formatWriteResults,
  hasSheetDirective,
  hasWriteDirective,
  parseSheetRequests,
  parseWriteRequests,
} from './sheets.js';
import { loadSkills } from './skills.js';

const MAX_HOPS = 2;

const TeamState = Annotation.Root({
  taskId: Annotation({ reducer: (a, b) => b ?? a, default: () => '' }),
  agentId: Annotation({ reducer: (a, b) => b ?? a, default: () => '' }),
  resultText: Annotation({ reducer: (a, b) => b ?? a, default: () => '' }),
  approvalId: Annotation({ reducer: (a, b) => b ?? a, default: () => null }),
  status: Annotation({ reducer: (a, b) => b ?? a, default: () => '' }),
  hops: Annotation({ reducer: (a, b) => b ?? a, default: () => 0 }),
});

/** Agent-id aliases: historical names that must resolve to a real agent.
 * "coordinator" is the leader's old name — leader/instructions.md still
 * calls it "The single coordinator agent" — but there is no
 * agents/coordinator/ directory, so any delegation to "coordinator"
 * used to die with ENOENT loading agents/coordinator/instructions.md
 * (e.g. strategist task task_mxheuhc9_oqn9rr, 2026-12-10). */
const AGENT_ALIASES = { coordinator: 'leader' };

export function resolveAgentId(id) {
  return AGENT_ALIASES[id] || id;
}

/** Pure routing: which agent owns this task? */
export function routeFor(task) {
  const text = `${task.title || ''} ${task.body || ''}`;
  const action = task.action || 'ask';
  if (
    action === 'change_budget' ||
    /ميزانية|budget|حملة|campaign|إعلان|تكلفة المحادثة|CTR|هاي أس|HI ACE/i.test(text)
  ) {
    return 'media-buyer';
  }
  if (/حجز|حجوزات|شيت|ماركتنج|مبيعات|تارجت|bookings|sales/i.test(text)) return 'ops-bookings';
  if (/النور|بارتيشن|ستاند|باب حديد|بوابة|elnour/i.test(text)) return 'elnour-home';
  if (/بوست|ريلز|محتوى|كابشن|فيسبوك|facebook/i.test(text)) return 'content';
  if (/تصميم|صورة|ديزاين|design/i.test(text)) return 'design';
  if (/رد|عميل|ماسنجر|واتساب|رسالة/i.test(text)) return 'customer-service';
  return 'leader';
}

/** Parse "REQUEST: <agent-id> :: <title> :: <body>" lines from agent output. */
export function parseAgentRequests(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*REQUEST:\s*([a-z-]+)\s*::\s*(.+?)\s*::\s*(.*)\s*$/);
    if (m) out.push({ agentId: m[1], title: m[2], body: m[3] || '' });
  }
  return out;
}

async function runOneAgent(agentId, task, extraContext = '', skillsContext = '') {
  agentId = resolveAgentId(agentId);
  if (agentId === 'ops-bookings') return runOpsTask(task, extraContext, skillsContext);
  if (agentId === 'media-buyer') return runMediaBuyerTask(task, extraContext, skillsContext);
  return runAgent(agentId, task, extraContext, skillsContext);
}

/** Does this agent actually have read_sheet in its permissions.json? */
async function agentCanReadSheet(agentId) {
  try {
    const agent = await loadAgent(resolveAgentId(agentId));
    return (agent.permissions.tools || []).includes('read_sheet');
  } catch {
    return false;
  }
}

/** Does this agent actually have write_sheet in its permissions.json? */
async function agentCanWriteSheet(agentId) {
  try {
    const agent = await loadAgent(resolveAgentId(agentId));
    return (agent.permissions.tools || []).includes('write_sheet');
  } catch {
    return false;
  }
}

/**
 * Layer A — task directive: if the task text contains READ_SHEET:
 * lines, execute the live reads server-side and return the values as
 * extra context for the agent's prompt. Gated on the agent having
 * read_sheet; a failure is reported as context, never hidden, and
 * never replaced with stale numbers.
 */
async function sheetContextFor(agentId, text) {
  if (!text || !hasSheetDirective(text)) return '';
  if (!(await agentCanReadSheet(agentId))) {
    return 'ملحوظة: طُلبت قراءة شيت في هذه المهمة، لكن هذا الوكيل ليس لديه أداة read_sheet في صلاحياته — لم تُنفَّذ القراءة. اطلب القراءة من المنسّق العام (leader) أو من وكيل لديه read_sheet.';
  }
  const results = await executeSheetRequests(text);
  return formatSheetResults(results);
}

/** Strip READ_SHEET:/WRITE_SHEET: lines from an agent reply (executed, not content). */
function stripSheetDirectives(text) {
  return String(text || '')
    .split('\n')
    .filter((line) => !/^\s*(READ_SHEET|WRITE_SHEET):/.test(line))
    .join('\n')
    .trim();
}

async function intakeNode(state) {
  const task = await getTask(state.taskId);
  if (!task) throw new Error(`Task not found: ${state.taskId}`);
  await updateTask(state.taskId, { status: 'routed' });
  await appendHistory(state.taskId, { event: 'intake', by: 'leader' });
  return { status: 'routed' };
}

async function routeNode(state) {
  const task = await getTask(state.taskId);
  const agentId = resolveAgentId(task.agentId || routeFor(task));
  await updateTask(state.taskId, { agentId, status: 'running' });
  await appendHistory(state.taskId, { event: 'routed', by: 'leader', agentId });
  return { agentId };
}

async function agentNode(state) {
  const task = await getTask(state.taskId);
  const parts = [];

  // Skills (team/skills/, src/skills.js): load the task's requested
  // skills once, record the audit (name+hash+mtime) on the task, and
  // inject the content into every agent run of this task. A missing
  // skill fails the task with a clear error — it must never silently
  // run without the skill it asked for. (POST /api/tasks already
  // rejects unknown skills; this covers a file removed after creation.)
  let skillsContext = '';
  if (Array.isArray(task.skills) && task.skills.length > 0) {
    try {
      const loaded = await loadSkills(task.skills);
      skillsContext = loaded.content;
      await updateTask(state.taskId, { loadedSkills: loaded.audit });
      await appendHistory(state.taskId, { event: 'skills_loaded', by: 'leader', skills: loaded.audit });
    } catch (err) {
      const resultText = `فشلت المهمة قبل التنفيذ: ${err.message}`;
      await updateTask(state.taskId, { status: 'failed', result: resultText });
      await appendHistory(state.taskId, { event: 'skills_failed', by: 'leader', error: err.message });
      return { resultText, status: 'failed' };
    }
  }

  if (Array.isArray(task.steps) && task.steps.length > 0) {
    // Multi-step task: leader decomposes, agents run in order, leader merges.
    for (const step of task.steps) {
      const stepAgent = resolveAgentId(step.agentId || routeFor(step));
      try {
        const stepContext = await sheetContextFor(stepAgent, `${step.title}\n${step.body || ''}`);
        const out = await runOneAgent(stepAgent, { title: step.title, body: step.body || '' }, stepContext, skillsContext);
        parts.push(`### ${step.title} (وكيل: ${stepAgent})\n${out.text}`);
      } catch (err) {
        // A model outage must not kill the whole task — record and continue.
        parts.push(`### ${step.title} (وكيل: ${stepAgent})\nتعذّر تشغيل الوكيل: ${err.message}`);
      }
      await appendHistory(state.taskId, { event: 'step_done', by: stepAgent, title: step.title });
    }
  } else {
    // Layer A: a READ_SHEET: directive in the task is executed live
    // server-side and the values go into the agent's prompt.
    const preContext = await sheetContextFor(state.agentId, `${task.title}\n${task.body || ''}`);
    let out;
    try {
      out = await runOneAgent(state.agentId, task, preContext, skillsContext);
    } catch (err) {
      out = { agentId: state.agentId, model: 'none', text: `تعذّر تشغيل الوكيل ${state.agentId}: ${err.message}` };
    }

    // Layer B: the agent itself asked for a sheet read in its reply.
    // Execute it live, then ask the agent again with the real data.
    // One follow-up round only, so a confused agent cannot loop.
    let finalText = out.text;
    if (parseSheetRequests(out.text).length > 0 && (await agentCanReadSheet(state.agentId))) {
      const results = await executeSheetRequests(out.text);
      const dataContext = formatSheetResults(results);
      const followUp = await runOneAgent(
        state.agentId,
        {
          title: task.title,
          body: `${task.body || ''}\n\n[وصلت بيانات الشيت التي طلبتها — أجب الآن باستخدام هذه الأرقام فقط، ولا تخترع غيرها]`,
        },
        [preContext, dataContext].filter(Boolean).join('\n\n'),
        skillsContext,
      );
      const first = stripSheetDirectives(out.text);
      finalText = [first, followUp.text].filter(Boolean).join('\n\n');
      out = { ...out, text: finalText };
    }

    // WRITE_SHEET: the agent asked to write to a sheet. Execute live
    // server-side, gated on write_sheet permission; sheets.js refuses
    // any sheet not marked writable (the ماركتنجى reference can never
    // be written). The execution report is appended to the result so
    // Ahmad sees exactly what was written where.
    if (hasWriteDirective(finalText)) {
      if (await agentCanWriteSheet(state.agentId)) {
        const writeResults = await executeWriteRequests(finalText);
        await appendHistory(state.taskId, {
          event: 'sheet_written', by: state.agentId,
          writes: writeResults.map((r) => ({ sheet: r.sheet, range: r.range, ok: r.ok })),
        });
        finalText = [stripSheetDirectives(finalText), formatWriteResults(writeResults)]
          .filter(Boolean).join('\n\n');
      } else {
        finalText = [stripSheetDirectives(finalText),
          '### تنفيذ الكتابة في الشيت\n- ❌ لم تُنفَّذ: هذا الوكيل ليس لديه أداة write_sheet في صلاحياته.']
          .filter(Boolean).join('\n\n');
      }
      out = { ...out, text: finalText };
    }

    parts.push(finalText);
    await appendHistory(state.taskId, { event: 'agent_done', by: state.agentId, model: out.model_name || out.model });

    // Inter-agent requests: this agent asked another agent for work.
    if (state.hops < MAX_HOPS) {
      const requests = parseAgentRequests(out.text);
      for (const req of requests) {
        const sub = await createTask({
          title: req.title,
          body: req.body,
          action: 'ask',
          requestedBy: state.agentId,
          agentId: req.agentId,
          parentId: state.taskId,
        });
        const subResult = await runTask(sub.id, state.hops + 1);
        parts.push(`\n### رد الوكيل ${req.agentId} على طلب ${state.agentId}\n${subResult.result || ''}`);
      }
    }
  }

  const resultText = parts.join('\n\n');
  await updateTask(state.taskId, { result: resultText });
  return { resultText, status: 'ran' };
}

async function gateNode(state) {
  const task = await getTask(state.taskId);
  // A task that already failed in the agent node (e.g. a requested
  // skill file is missing) stays failed — the gate must not overwrite
  // it to done/awaiting_approval.
  if (state.status === 'failed' || task.status === 'failed') {
    return { status: 'failed' };
  }
  if (isGatedAction(task.action)) {
    // Gated action: never execute — park in pending approval.
    const approval = await createApproval({
      taskId: state.taskId,
      agentId: state.agentId,
      action: task.action,
      detail: (state.resultText || '').slice(0, 1000),
    });
    await updateTask(state.taskId, { status: 'awaiting_approval', approvalId: approval.id });
    await appendHistory(state.taskId, { event: 'parked_for_approval', by: 'leader', approvalId: approval.id });
    return { approvalId: approval.id, status: 'awaiting_approval' };
  }
  await updateTask(state.taskId, { status: 'done' });
  return { status: 'done' };
}

export function buildGraph() {
  return new StateGraph(TeamState)
    .addNode('intake', intakeNode)
    .addNode('route', routeNode)
    .addNode('agent', agentNode)
    .addNode('gate', gateNode)
    .addEdge(START, 'intake')
    .addEdge('intake', 'route')
    .addEdge('route', 'agent')
    .addEdge('agent', 'gate')
    .addEdge('gate', END)
    .compile();
}

let graph = null;

/** Run a task (by id) through the leader's graph. Returns the final task record. */
export async function runTask(taskId, hops = 0) {
  if (!graph) graph = buildGraph();
  await graph.invoke({ taskId, hops });
  return getTask(taskId);
}
