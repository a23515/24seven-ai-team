// Real Google Sheets reads + writes via a service account.
//
// Reads are live for registered sheets. Writes (WRITE_SHEET directive,
// see src/leader.js) are allowed ONLY to registry entries marked
// writable:true — currently the agents' own bookings sheet
// («ماركتنجى — الوكلاء», Ahmad's decision 2026-12-11). «ماركتنجى»
// itself is the read-only reference for reconciliation: it is shared
// Viewer-only AND marked writable:false here, so no agent write can
// touch it even if sharing changes later.
//
// This is the stage-2 implementation documented in src/agents/ops.js:
// the team finally reads the live sheets instead of the Dec 7 snapshot.
//
// HOW IT WORKS
// - The service-account JSON key is NEVER in the repo or the image.
//   It is bind-mounted read-only at runtime
//   (/run/secrets/service-account.json, see docker-compose.yml) and its
//   path comes from GOOGLE_SERVICE_ACCOUNT_KEY_PATH. The key contents
//   are never logged, printed, or returned by any function here.
// - Auth: RS256 JWT signed with Node's built-in crypto, exchanged for
//   an OAuth2 access token (scope: spreadsheets.readonly, 1h, cached).
// - Reads: Sheets API v4 values.get by spreadsheet ID + A1 range.
// - Only the sheets in SHEET_REGISTRY (or an explicit spreadsheet ID
//   the service account was shared on) can be read. Nothing is written.
//
// HOW AGENTS USE IT (see src/leader.js)
// - Layer A (task directive): a task whose title/body contains a line
//   `READ_SHEET: <sheet> :: <range>` has the read executed server-side
//   and the values injected into the agent's prompt as extra context.
// - Layer B (agent-triggered): an agent whose permissions include
//   read_sheet may write the same line in its reply; the leader runs
//   the read and asks the agent again with the data.
// - Both layers are gated on the agent actually having read_sheet in
//   its permissions.json. If the live read fails, the agent gets an
//   explicit failure note — never silently stale numbers.

import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const MAX_ROWS_PER_RANGE = 150;
// Long free-text cells (e.g. the daily trip list in «ماركتنجى») would
// otherwise flood the agent's context window — the local models run
// with a 4096-token context. Numbers and short fields survive intact.
const MAX_CELL_CHARS = 200;

export const keyPath = () =>
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH || '/run/secrets/service-account.json';

// Sheets the team is allowed to read. Friendly names (Arabic + English)
// map to the real spreadsheet IDs. Default ranges are the tabs each
// sheet's agents normally need; any tab/range can be requested
// explicitly with a READ_SHEET directive.
export const SHEET_REGISTRY = {
  marketing: {
    aliases: ['marketing', 'ماركتنجى', 'ماركتنجي', 'ماركتنج'],
    id: '1rQL909WdpZaGZ85C09WD3ICCS_Q4tq-Y55YvjN6kyPo',
    name: 'ماركتنجى',
    writable: false, // reference sheet — never written by agents
    defaultRanges: ["'ديسمبر 2026'!A1:Z200", "'أرباح وتارجت ديسمبر 2026'!A1:Z100"],
  },
  agents: {
    aliases: ['agents', 'agents-sheet', 'شيت الوكلاء', 'ماركتنجى الوكلاء', 'ماركتنجى — الوكلاء'],
    id: '1-UPxGqIQFTvmCBhKrtE6AcQuBH-dDpQqbhc6tSuo9kA',
    name: 'ماركتنجى — الوكلاء',
    writable: true, // the agents' own bookings sheet (created 2026-12-11)
    defaultRanges: ["'ديسمبر 2026'!A1:Z200", "'أرباح وتارجت ديسمبر 2026'!A1:Z100"],
  },
  main: {
    aliases: ['main', 'الرئيسي', 'الشيت الرئيسي', '24seven 2026', 'أمر الحجز'],
    id: '1-YglRYU8RZ6fl8xoWBNgxiV5IRna4KgE8ynpjsjtCD4',
    name: '24seven 2026',
    writable: false, // moderator's bookings sheet — read-only for agents
    defaultRanges: ["'امر حجز عميل'!A3000:AZ5000"],
  },
  debt: {
    aliases: ['debt', 'debts', 'الديون', 'ديون'],
    id: '1wd795qR2VpDmnkgy5a01hb7W1zOssbr6eXMNdcwBcmQ',
    name: 'الديون',
    writable: false,
    defaultRanges: ["'الديون'!A1:Z200", "'الدخل الشهري'!A1:Z100", "'خطة السداد'!A1:Z200", "'السداد شهرياً'!A1:Z200"],
  },
};

let cachedKey = null;
let cachedToken = null; // { token, expMs }

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

/** Load + cache the service-account JSON (path only; contents never logged). */
export async function loadServiceAccountKey() {
  if (cachedKey) return cachedKey;
  const path = keyPath();
  let raw;
  try {
    raw = await fs.readFile(path, 'utf8');
  } catch (err) {
    throw new Error(
      `Service-account key not found at ${path} (${err.code || err.message}). ` +
        'Mount it read-only at runtime; it is never stored in the repo or image.',
    );
  }
  const parsed = JSON.parse(raw);
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error(`Service-account key at ${path} is missing client_email/private_key.`);
  }
  cachedKey = parsed;
  return parsed;
}

/** RS256 JWT for the OAuth2 JWT-bearer grant (Node built-ins only). */
function makeServiceAccountJwt(key) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: key.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    exp: now + 3600,
    iat: now,
  };
  const input = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(input, 'utf8'), key.private_key);
  return `${input}.${base64url(signature)}`;
}

/** OAuth2 access token, cached until ~1 minute before expiry. */
export async function getAccessToken() {
  if (cachedToken && Date.now() < cachedToken.expMs - 60000) return cachedToken.token;
  const key = await loadServiceAccountKey();
  const assertion = makeServiceAccountJwt(key);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Google token exchange failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('Google token exchange returned no access_token.');
  cachedToken = { token: data.access_token, expMs: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedToken.token;
}

async function sheetsGet(path, label) {
  const token = await getAccessToken();
  const res = await fetch(`${SHEETS_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Sheets API ${label} failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  return res.json();
}

/** Read one A1 range. Returns { range, values } (values = [] when empty). */
export async function readSheetValues(spreadsheetId, range) {
  const data = await sheetsGet(
    `/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    `values.get ${range}`,
  );
  return { range: data.range || range, values: Array.isArray(data.values) ? data.values : [] };
}

/** List tab titles of a spreadsheet. */
export async function getSheetTabs(spreadsheetId) {
  const data = await sheetsGet(`/${spreadsheetId}?fields=sheets.properties`, 'spreadsheets.get');
  return (data.sheets || []).map((s) => s.properties?.title).filter(Boolean);
}

/** Resolve a sheet reference: registry alias (Arabic/English) or a bare spreadsheet ID. */
export function resolveSheet(ref) {
  const clean = String(ref || '').trim();
  if (!clean) return { ok: false, error: 'empty sheet reference' };
  const lower = clean.toLowerCase();
  for (const [key, sheet] of Object.entries(SHEET_REGISTRY)) {
    if (key === lower || sheet.aliases.some((a) => a.toLowerCase() === lower)) {
      return { ok: true, key, ...sheet };
    }
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(clean)) {
    // Explicit spreadsheet ID the service account was shared on.
    return { ok: true, key: null, id: clean, name: clean, defaultRanges: null };
  }
  return { ok: false, error: `unknown sheet "${clean}" (known: ماركتنجى/marketing, الديون/debt, or a spreadsheet ID)` };
}

/** Parse `READ_SHEET: <sheet> :: <range>` lines (range optional). */
export function parseSheetRequests(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*READ_SHEET:\s*([^:]+?)(?:\s*::\s*(.+?))?\s*$/);
    if (m) out.push({ sheet: m[1].trim(), range: (m[2] || '').trim() || null });
  }
  return out;
}

export function hasSheetDirective(text) {
  return /^\s*READ_SHEET:/m.test(String(text || ''));
}

/**
 * Execute all READ_SHEET directives in a text.
 * Returns one result per directive: { sheet, range, ok, values?, rows?, error? }.
 * A failure in one read never blocks the others.
 */
export async function executeSheetRequests(text) {
  const requests = parseSheetRequests(text);
  const results = [];
  for (const req of requests) {
    const resolved = resolveSheet(req.sheet);
    if (!resolved.ok) {
      results.push({ sheet: req.sheet, range: req.range, ok: false, error: resolved.error });
      continue;
    }
    let ranges = req.range ? [req.range] : resolved.defaultRanges;
    if (!ranges) {
      // Bare spreadsheet ID with no range: read its first tab.
      try {
        const tabs = await getSheetTabs(resolved.id);
        if (!tabs.length) throw new Error('spreadsheet has no tabs');
        ranges = [`'${tabs[0]}'!A1:Z200`];
      } catch (err) {
        results.push({ sheet: resolved.name, range: null, ok: false, error: err.message });
        continue;
      }
    }
    for (const range of ranges) {
      try {
        const { values } = await readSheetValues(resolved.id, range);
        results.push({ sheet: resolved.name, range, ok: true, values, rows: values.length });
      } catch (err) {
        results.push({ sheet: resolved.name, range, ok: false, error: err.message });
      }
    }
  }
  return results;
}

/** Read a registered sheet's default ranges (used by ops/media-buyer). */
export async function readRegisteredSheet(key) {
  const sheet = SHEET_REGISTRY[key];
  if (!sheet) throw new Error(`unknown registered sheet "${key}"`);
  const results = [];
  for (const range of sheet.defaultRanges) {
    try {
      const { values } = await readSheetValues(sheet.id, range);
      results.push({ sheet: sheet.name, range, ok: true, values, rows: values.length });
    } catch (err) {
      results.push({ sheet: sheet.name, range, ok: false, error: err.message });
    }
  }
  return results;
}

function renderValues(values) {
  const rows = (values || []).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  const shown = rows.slice(0, MAX_ROWS_PER_RANGE);
  const lines = shown.map((r) =>
    r
      .map((c) => {
        const s = String(c ?? '');
        return s.length > MAX_CELL_CHARS ? `${s.slice(0, MAX_CELL_CHARS)}…` : s;
      })
      .join('\t'),
  );
  if (rows.length > MAX_ROWS_PER_RANGE) {
    lines.push(`… (${rows.length - MAX_ROWS_PER_RANGE} صف إضافي لم تُعرض — اطلب نطاقًا أضيق إن احتجتها)`);
  }
  return lines.join('\n') || '(فارغ)';
}

/** Render executed reads as agent context. Failures are stated, never hidden. */
export function formatSheetResults(results) {
  if (!results.length) return '';
  const parts = [
    `بيانات حية من Google Sheets — قُرئت مباشرة الآن عبر حساب الخدمة (قراءة فقط)، ${new Date().toISOString()}:`,
  ];
  for (const r of results) {
    if (r.ok) {
      parts.push(`### ${r.sheet} — ${r.range} (${r.rows} صف)\n${renderValues(r.values)}`);
    } else {
      parts.push(`### ${r.sheet} — ${r.range || '؟'}: تعذّر القراءة: ${r.error}`);
    }
  }
  parts.push('استخدم هذه الأرقام فقط. إن سُئلت عن رقم غير موجود هنا، قل إنه غير متوفر ولا تخترعه.');
  return parts.join('\n\n');
}

/** Write values to one A1 range (RAW). Returns updatedCells count. */
export async function writeSheetValues(spreadsheetId, range, values) {
  const token = await getAccessToken();
  const res = await fetch(
    `${SHEETS_API}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Sheets API values.update ${range} failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  return { updatedCells: data.updatedCells || 0, updatedRange: data.updatedRange || range };
}

/**
 * Parse `WRITE_SHEET: <sheet> :: <range> :: <JSON 2D array>` lines.
 * The JSON must be an array of row arrays. Invalid JSON is reported,
 * never guessed.
 */
export function parseWriteRequests(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*WRITE_SHEET:\s*(.+?)\s*::\s*(.+?)\s*::\s*(\[.*\])\s*$/);
    if (m) out.push({ sheet: m[1].trim(), range: m[2].trim(), json: m[3].trim() });
  }
  return out;
}

export function hasWriteDirective(text) {
  return /^\s*WRITE_SHEET:/m.test(String(text || ''));
}

/**
 * Execute WRITE_SHEET directives. Only registry sheets marked
 * writable:true accept writes; the reference «ماركتنجى» and the debt
 * sheet are refused here in code, whatever their sharing says.
 */
export async function executeWriteRequests(text) {
  const requests = parseWriteRequests(text);
  const results = [];
  for (const req of requests) {
    const resolved = resolveSheet(req.sheet);
    if (!resolved.ok) {
      results.push({ sheet: req.sheet, range: req.range, ok: false, error: resolved.error });
      continue;
    }
    if (!resolved.writable) {
      results.push({
        sheet: resolved.name, range: req.range, ok: false,
        error: `«${resolved.name}» شيت مرجعي قراءة فقط — الكتابة فيه ممنوعة على الوكلاء. اكتب في «شيت الوكلاء» فقط.`,
      });
      continue;
    }
    let values;
    try {
      values = JSON.parse(req.json);
      if (!Array.isArray(values) || values.some((r) => !Array.isArray(r))) {
        throw new Error('values must be a JSON array of row arrays');
      }
    } catch (err) {
      results.push({ sheet: resolved.name, range: req.range, ok: false, error: `JSON غير صالح: ${err.message}` });
      continue;
    }
    try {
      const { updatedCells, updatedRange } = await writeSheetValues(resolved.id, req.range, values);
      results.push({ sheet: resolved.name, range: updatedRange, ok: true, updatedCells });
    } catch (err) {
      results.push({ sheet: resolved.name, range: req.range, ok: false, error: err.message });
    }
  }
  return results;
}

/** Render executed writes as a report appended to the task result. */
export function formatWriteResults(results) {
  if (!results.length) return '';
  const lines = ['### تنفيذ الكتابة في الشيت'];
  for (const r of results) {
    lines.push(r.ok
      ? `- ✅ كُتب في «${r.sheet}» نطاق ${r.range} (${r.updatedCells} خلية)`
      : `- ❌ فشلت الكتابة في «${r.sheet}» نطاق ${r.range}: ${r.error}`);
  }
  return lines.join('\n');
}

let statusCache = null;

/** Live status of the Sheets wiring (key present? token OK? tabs readable?). Cached 60s. */
export async function getSheetStatus() {
  if (statusCache && Date.now() - statusCache.at < 60000) return statusCache.value;
  const status = {
    live: false,
    key_path: keyPath(),
    key_present: false,
    key_email: null,
    token_ok: false,
    error: null,
    sheets: Object.values(SHEET_REGISTRY).map((s) => ({ name: s.name, id: s.id, tabs: null })),
  };
  try {
    const key = await loadServiceAccountKey();
    status.key_present = true;
    status.key_email = key.client_email;
  } catch (err) {
    status.error = err.message;
    statusCache = { at: Date.now(), value: status };
    return status;
  }
  try {
    await getAccessToken();
    status.token_ok = true;
  } catch (err) {
    status.error = err.message;
    statusCache = { at: Date.now(), value: status };
    return status;
  }
  let allTabsOk = true;
  for (const entry of status.sheets) {
    try {
      entry.tabs = await getSheetTabs(entry.id);
    } catch (err) {
      allTabsOk = false;
      entry.error = err.message;
    }
  }
  status.live = status.token_ok && allTabsOk;
  if (!status.live && !status.error) status.error = 'could not list tabs on one or more sheets';
  statusCache = { at: Date.now(), value: status };
  return status;
}
