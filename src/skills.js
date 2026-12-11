// Skills system (approved by Ahmad 2026-12-11, idea from Omar Maher's
// one-person-company video): reusable work-method files in team/skills/,
// one Markdown file per skill. A task references skills by name
// (POST /api/tasks { skills: ["copywriting-24seven"] }); the task engine
// loads the files and injects their content into the agent's prompt
// BEFORE execution, in this order: agent base prompt -> skills ->
// approval gates / governing rules last (see agents/base.js).
//
// A skill name that does not exist REJECTS the task with a clear error —
// a task must never silently run without the skill it asked for.
// Every load returns an audit record (name + content hash + file mtime)
// that is stored on the task, so any result can be traced to the exact
// skill version that produced it. Ahmad's corrections update the skill
// file itself (repo commit), never a one-off prompt.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const skillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');

// Skill names are file basenames: lowercase letters, digits, dashes.
// Anything else (path separators, dots, traversal) is rejected outright.
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

export class SkillError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SkillError';
    this.statusCode = 400;
  }
}

/** Names of all skills currently available in team/skills/. */
export async function listSkills() {
  try {
    const entries = await fs.readdir(skillsDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .map((e) => e.name.replace(/\.md$/, ''))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Load and verify the requested skills.
 * @param {string[]} names skill names (file basenames without .md)
 * @returns {Promise<{content: string, audit: Array<{name: string, hash: string, mtime: string}>}>}
 *   content: combined Markdown ready to inject into the prompt ('' when
 *   no skills requested); audit: one record per loaded skill.
 * @throws {SkillError} when a name is invalid or the file does not exist.
 */
export async function loadSkills(names) {
  if (names === undefined || names === null) return { content: '', audit: [] };
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) {
    throw new SkillError('skills must be an array of skill names (strings)');
  }
  const parts = [];
  const audit = [];
  for (const name of names) {
    if (!SKILL_NAME_RE.test(name)) {
      throw new SkillError(`Invalid skill name: '${name}'. Use the file basename from team/skills/ (lowercase letters, digits, dashes).`);
    }
    const filePath = path.join(skillsDir, `${name}.md`);
    let content;
    let stat;
    try {
      [content, stat] = await Promise.all([fs.readFile(filePath, 'utf8'), fs.stat(filePath)]);
    } catch (err) {
      if (err.code === 'ENOENT') {
        const available = await listSkills();
        throw new SkillError(
          `Skill '${name}' not found in team/skills/. Task rejected — it must not run without its skill. Available skills: ${available.join(', ') || '(none)'}`,
        );
      }
      throw err;
    }
    const hash = crypto.createHash('md5').update(content, 'utf8').digest('hex').slice(0, 8);
    parts.push(`--- SKILL: ${name} ---\n${content.trim()}`);
    audit.push({ name, hash, mtime: stat.mtime.toISOString() });
  }
  const content = parts.length
    ? `## Skills محمّلة لهذه المهمة (طريقة الشغل الملزمة — امشِ عليها حرفيًا)\n\n${parts.join('\n\n')}`
    : '';
  return { content, audit };
}
