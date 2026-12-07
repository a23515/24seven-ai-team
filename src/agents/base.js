// Base agent runner: loads an agent's own instructions, memory and
// permissions, builds its system prompt, and calls its assigned model
// (local Ollama or strong Gemini API, per permissions.model).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatLocal } from '../models/local.js';
import { chatStrong } from '../models/strong.js';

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

export function buildSystemPrompt(agent, extraContext = '') {
  return [
    agent.instructions,
    '## ذاكرتك',
    agent.memory,
    '## صلاحياتك',
    JSON.stringify(agent.permissions, null, 2),
    '## قواعد ملزمة',
    '- لا تنشر ولا ترسل ولا تحجز ولا تغيّر أي ميزانية بنفسك أبدًا. أي طلب من هذا النوع يتحوّل إلى اقتراح مكتوب بانتظار موافقة أحمد.',
    '- لا تخترع أسعارًا أو أرقامًا أو حقائق. إن لم تعرف الإجابة، قل ذلك صراحة واطلب التوضيح.',
    '- لطلب شغل من وكيل آخر، اكتب سطرًا بهذا الشكل بالظبط في ردك: REQUEST: <agent-id> :: <title> :: <body>',
    '- رد بالعربية المصرية، مختصر ومباشر.',
    extraContext ? `## سياق إضافي\n${extraContext}` : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Run any agent by id with its own model.
 * @returns {Promise<{agentId:string, model:string, text:string}>}
 */
export async function runAgent(id, task, extraContext = '') {
  const agent = await loadAgent(id);
  const messages = [
    { role: 'system', content: buildSystemPrompt(agent, extraContext) },
    { role: 'user', content: `المهمة: ${task.title}\n${task.body || ''}` },
  ];
  const model = agent.permissions.model;
  const text = model === 'strong' ? await chatStrong(messages) : await chatLocal(messages);
  return { agentId: id, model, text };
}
