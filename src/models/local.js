// Local open-model client (Ollama). No per-token billing.
// Reads OLLAMA_HOST / OLLAMA_MODEL_LOCAL from the environment.
// Each agent has its own model (see MODELS.md): chatLocal takes an
// optional per-agent model name; without one it uses the env default.
// Ollama loads models on demand and unloads idle ones, so several
// small models can share the 8 GB server — only the model in use
// occupies RAM.

const host = () => (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
const defaultModel = () => process.env.OLLAMA_MODEL_LOCAL || 'qwen2.5:3b';

export function localModelName(override) {
  return override || defaultModel();
}

export async function ollamaHealthy() {
  try {
    const res = await fetch(`${host()}/api/tags`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Chat with the local model.
 * @param {Array<{role:string, content:string}>} messages
 * @param {string} [modelName] per-agent model override (see MODELS.md)
 * @returns {Promise<string>} assistant text
 *
 * NOTE (2026-12-10): timeout is 10 min, not 3 — CPU inference on the
 * 4-vCPU VPS is slow (qwen2.5:3b took ~2m50s for a long prompt on its
 * first load) and tasks run async anyway, so a tight timeout only
 * kills good work. num_predict caps the reply at ~800 tokens so a
 * verbose agent can't run forever.
 */
export async function chatLocal(messages, modelName) {
  const model = localModelName(modelName);
  const res = await fetch(`${host()}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      options: { temperature: 0.2, num_predict: 800 },
    }),
    signal: AbortSignal.timeout(600000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ollama error ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.message && data.message.content ? data.message.content : '').trim();
}
