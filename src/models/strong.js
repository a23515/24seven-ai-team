// Strong-model client (Google Gemini API, free tier, via its
// OpenAI-compatible endpoint).
// Used ONLY by the leader, media-buyer and elnour-home agents.
// The key is read from GEMINI_API_KEY ONLY, and is NEVER logged.
//
// History: this client used to call the Anthropic Messages API (Claude).
// On 2026-12-07 Ahmad chose the FREE Gemini tier (Google AI Studio)
// for the strong agents instead of the paid Anthropic API, so the
// Anthropic wiring was replaced. There is no Anthropic key anywhere
// in this project and none is needed.
//
// NOTE: MUSE_API_KEY is deliberately NOT read here. In the Elnour bot,
// MUSE_API_KEY is the bot's OWN API secret (X-Api-Key for /api/send
// etc.), not a model key — sending it to Google would both fail and
// leak the bot's secret. The Gemini key must be provided separately
// via GEMINI_API_KEY (secure flow, never in chat or in files).
//
// Free-tier notes: the key comes from Google AI Studio (aistudio.google.com),
// no credit card. Default model is gemini-3.5-flash-lite. Free-tier quotas
// are per-model daily caps and Google may change them; if the free tier
// ever blocks, the same client works with any Gemini model by setting
// GEMINI_MODEL.

const apiKey = () => process.env.GEMINI_API_KEY || '';
const defaultModel = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

export function strongModelName(override) {
  return override || defaultModel();
}

export function strongConfigured() {
  return Boolean(apiKey());
}

/**
 * Chat with the strong model.
 * @param {Array<{role:string, content:string}>} messages
 * @param {string} [modelName] per-agent model override (see MODELS.md)
 * @returns {Promise<string>} assistant text
 */
export async function chatStrong(messages, modelName) {
  if (!apiKey()) {
    throw new Error('Strong model not configured: set GEMINI_API_KEY in .env');
  }
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey()}`,
    },
    body: JSON.stringify({
      model: strongModelName(modelName),
      messages,
      max_tokens: 1500,
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gemini API error ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content
      .filter((p) => p?.type === 'text')
      .map((p) => p.text)
      .join('\n')
      .trim();
  }
  return String(content || '').trim();
}
