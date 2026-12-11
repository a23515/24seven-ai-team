// Base agent runner: loads an agent's own instructions, memory and
// permissions, builds its system prompt, and calls its assigned model
// (local Ollama or strong Gemini API, per permissions.model).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatLocal, localModelName } from '../models/local.js';
import { chatStrong, strongModelName } from '../models/strong.js';

const agentsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../agents');

export async function loadAgent(id) {
  const [instructions, memory, permissionsRaw] = await Promise.all([
    fs.readFile(path.join(agentsDir, id, 'instructions.md'), 'utf8'),
    fs.readFile(path.join(agentsDir, id, 'memory.md'), 'utf8'),
    fs.readFile(path.join(agentsDir, id, 'permissions.json'), 'utf8'),
  ]);
  return { id, instructions, memory, permissions: JSON.parse(permissionsRaw) };
}

export async function listAgents() {
  const ids = (await fs.readdir(agentsDir, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const agents = [];
  for (const id of ids) {
    try {
      const agent = await loadAgent(id);
      agents.push({
        id,
        model: agent.permissions.model,
        // Each agent's own model (MODELS.md). Falls back to the tier
        // default when model_name is not set in permissions.json.
        model_name:
          agent.permissions.model_name ||
          (agent.permissions.model === 'strong' ? strongModelName() : localModelName()),
        tools: agent.permissions.tools || [],
        can_publish: agent.permissions.can_publish,
        can_send: agent.permissions.can_send,
        can_book: agent.permissions.can_book,
        can_change_budget: agent.permissions.can_change_budget,
        needs_approval_for: agent.permissions.needs_approval_for || [],
      });
    } catch {
      // Skip agents whose files are incomplete.
    }
  }
  return agents;
}

export function buildSystemPrompt(agent, extraContext = '', skillsContext = '') {
  // read_sheet is a REAL tool now (src/sheets.js): agents that have it
  // in permissions.json may request a live sheet read by writing a
  // READ_SHEET: line in their reply; the leader executes it and asks
  // them again with the data. Agents without it in permissions.json
  // never see this rule and the leader refuses their reads.
  const canReadSheet = (agent.permissions.tools || []).includes('read_sheet');
  const sheetRule = canReadSheet
    ? '- لقراءة شيت جوجل حيًا (قراءة فقط)، اكتب سطرًا بهذا الشكل بالظبط في ردك: READ_SHEET: <الشيت> :: <النطاق> — مثال: READ_SHEET: ماركتنجى :: \'ديسمبر 2026\'!A1:Z100 — الشيتات المتاحة: ماركتنجى (marketing) والديون (debt)، أو النطاق ممكن يكون اسم تبويب فقط. السيرفر يجلب البيانات ويسألك مرة أخرى بها؛ استخدم الأرقام التي ترجع لك فقط، ولو فشلت القراءة قل ذلك صراحة ولا تخترع أرقامًا.'
    : '';
  return [
    agent.instructions,
    '## ذاكرتك',
    agent.memory,
    '## صلاحياتك',
    JSON.stringify(agent.permissions, null, 2),
    // Skills (team/skills/, src/skills.js) load after the agent's own
    // base prompt and BEFORE the binding rules, so the approval gates
    // always stay last and governing — a skill can never override them.
    skillsContext,
    '## قواعد ملزمة',
    '- لا تنشر ولا ترسل ولا تحجز ولا تغيّر أي ميزانية بنفسك أبدًا. أي طلب من هذا النوع يتحوّل إلى اقتراح مكتوب بانتظار موافقة أحمد.',
    '- لا تخترع أسعارًا أو أرقامًا أو حقائق. إن لم تعرف الإجابة، قل ذلك صراحة واطلب التوضيح.',
    "- لطلب شغل من وكيل آخر، اكتب سطرًا بهذا الشكل بالظبط في ردك: REQUEST: <agent-id> :: <title> :: <body>",
    sheetRule,
    '- رد بالعربية المصرية، مختصر ومباشر.',
    extraContext ? `## سياق إضافي\n${extraContext}` : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Run any agent by id with its OWN model.
 * Each agent has its own model_name in permissions.json (MODELS.md),
 * its own instructions.md + memory.md, and every run builds a fresh
 * message list from that agent's own files only — no conversation
 * state is shared between agents. The returned model_name is the
 * exact model that answered, so the leader's history records it.
 * @returns {Promise<{agentId:string, model:string, model_name:string, text:string}>}
 */
export async function runAgent(id, task, extraContext = '', skillsContext = '') {
  const agent = await loadAgent(id);
  const messages = [
    { role: 'system', content: buildSystemPrompt(agent, extraContext, skillsContext) },
    { role: 'user', content: `المهمة: ${task.title}\n${task.body || ''}` },
  ];
  const model = agent.permissions.model;
  const modelName =
    agent.permissions.model_name ||
    (model === 'strong' ? strongModelName() : localModelName());
  const text = model === 'strong' ? await chatStrong(messages, modelName) : await chatLocal(messages, modelName);
  return { agentId: id, model, model_name: modelName, text };
}
