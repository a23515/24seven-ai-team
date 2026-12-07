// Local open-model client (Ollama). No per-token billing.
// Reads OLLAMA_HOST / OLLAMA_MODEL_LOCAL from the environment.

const host = () => (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
const model = () => process.env.OLLAMA_MODEL_LOCAL || 'qwen2.5:3b';

export function localModelName() {
  return model();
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
 * @returns {Promise<string>} assistant text
 */
export async function chatLocal(messages) {
  const res = await fetch(`${host()}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model(),
      messages,
      stream: false,
      options: { temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ollama error ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.message && data.message.content ? data.message.content : '').trim();
}
