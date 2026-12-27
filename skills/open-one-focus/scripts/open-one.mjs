#!/usr/bin/env node
/**
 * 晨汐日课 (open-one) 零依赖 Node 22+ CLI。
 * 严格通过 backend HTTP REST API 读写数据，绝不直接操作 SQLite 文件。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI_VERSION = '0.12.0';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CANDIDATE_REPO_ROOT = path.resolve(__dirname, '../../..');

const BOOLEAN_FLAGS = new Set([
  'compact',
  'help',
  'version',
  'mit',
  'done',
  'undone',
  'abandon',
  'reopen',
  'replace',
  'draft',
  'include-scheduled',
  'include-drafts',
  'include-archived',
  'all',
  'archive',
  'unarchive',
  'no-leap',
  'yearly',
  'undo',
  'backfill',
  'force',
  'leap',
  'once',
  'snooze',
  'mute-reminder',
  'unmute-reminder',
  'favorite',
  'clear-tags',
]);

const MULTI_FLAGS = new Set(['subtask', 'remove-reminder', 'tags']);
const FEELING_LABELS = {
  very_bad: '很不好',
  bad: '不太好',
  neutral: '一般',
  good: '不错',
  very_good: '很好',
};
const ENERGY_LABELS = { low: '疲惫', medium: '适中', high: '充沛' };

function findSummaryLevel(value, labels) {
  if (value === '') return '';
  return Object.entries(labels).find(([code, label]) => code === value || label === value)?.[0];
}

function parseEnvFile(filePath, allowedKeys, allowToken) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx === -1) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    const val = cleaned.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!key || !allowedKeys.has(key) || key in process.env) continue;
    if (key === 'OPEN_ONE_API_TOKEN' && !allowToken) continue;
    process.env[key] = val;
  }
  return true;
}

function isOpenOneWorkspaceRoot(dirPath) {
  try {
    const pkgPath = path.join(dirPath, 'package.json');
    const backendPkgPath = path.join(dirPath, 'backend', 'package.json');
    if (!fs.existsSync(pkgPath) || !fs.existsSync(backendPkgPath)) return false;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg?.name === 'open-one';
  } catch {
    return false;
  }
}

function loadFallbackEnv() {
  // Never override explicit caller environment or inherit tokens from files
  // when caller explicitly configures URL/token or disables dotenv fallback.
  if (process.env.OPEN_ONE_NO_DOTENV === '1') return;
  const hasExplicitUrl = process.env.OPEN_ONE_API_URL !== undefined;
  const hasExplicitToken = process.env.OPEN_ONE_API_TOKEN !== undefined;
  if (hasExplicitUrl && hasExplicitToken) return;

  const allowTokenInheritance = !hasExplicitUrl && !hasExplicitToken;

  // 1. Standalone user config: OPEN_ONE_ENV_FILE or ~/.config/open-one/env
  const userConfigPath =
    (process.env.OPEN_ONE_ENV_FILE || '').trim() ||
    path.join(os.homedir(), '.config', 'open-one', 'env');
  const userAllowedKeys = new Set([
    'OPEN_ONE_API_URL',
    'OPEN_ONE_API_TOKEN',
    'OPEN_ONE_TIMEOUT_MS',
    'OPEN_ONE_ACTOR',
  ]);
  const loadedUserConfig = parseEnvFile(userConfigPath, userAllowedKeys, allowTokenInheritance);

  // 2. Monorepo .env fallback (only when actually running inside the open-one repository)
  if (!loadedUserConfig && isOpenOneWorkspaceRoot(CANDIDATE_REPO_ROOT)) {
    const repoEnvPath = path.join(CANDIDATE_REPO_ROOT, '.env');
    const repoAllowedKeys = new Set([
      'BACKEND_HOST',
      'BACKEND_PORT',
      'OPEN_ONE_API_URL',
      'OPEN_ONE_API_TOKEN',
      'OPEN_ONE_TIMEOUT_MS',
    ]);
    parseEnvFile(repoEnvPath, repoAllowedKeys, allowTokenInheritance);
  }
}

loadFallbackEnv();

const host = process.env.BACKEND_HOST || '127.0.0.1';
const port = process.env.BACKEND_PORT || '3001';
const BASE_URL = (process.env.OPEN_ONE_API_URL || `http://${host}:${port}`).replace(/\/$/, '');
const API_TOKEN = (process.env.OPEN_ONE_API_TOKEN || '').trim();
const DEFAULT_ACTOR = (process.env.OPEN_ONE_ACTOR || 'open-one-cli').trim() || 'open-one-cli';
const rawTimeout = Number(process.env.OPEN_ONE_TIMEOUT_MS ?? 15000);
const TIMEOUT_MS = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.floor(rawTimeout) : 15000;

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (afterDoubleDash) {
      positionals.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '-v') {
      flags.version = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const stripped = arg.slice(2);
    const eqIdx = stripped.indexOf('=');
    if (eqIdx !== -1) {
      const key = stripped.slice(0, eqIdx);
      const val = stripped.slice(eqIdx + 1);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = val !== 'false' && val !== '0';
      } else if (MULTI_FLAGS.has(key)) {
        flags[key] = Array.isArray(flags[key]) ? [...flags[key], val] : [val];
      } else {
        flags[key] = val;
      }
      continue;
    }
    if (BOOLEAN_FLAGS.has(stripped)) {
      flags[stripped] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      if (MULTI_FLAGS.has(stripped)) {
        flags[stripped] = Array.isArray(flags[stripped]) ? [...flags[stripped], next] : [next];
      } else {
        flags[stripped] = next;
      }
      i += 1;
    } else {
      flags[stripped] = true;
    }
  }
  return { positionals, flags };
}

async function readStdinText() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function apiRequest(apiPath, options = {}) {
  const { method = 'GET', body, idempotencyKey } = options;
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (API_TOKEN) {
    headers.Authorization = `Bearer ${API_TOKEN}`;
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  let res;
  try {
    res = await fetch(`${BASE_URL}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const detail = isTimeout
      ? `请求超时（>${TIMEOUT_MS}ms）`
      : err instanceof Error
        ? err.message
        : String(err);
    const wrapped = new Error(
      `无法连接后端 ${BASE_URL}：${detail}（请确认服务已启动，并检查 OPEN_ONE_API_URL 或 ~/.config/open-one/env）`,
    );
    wrapped.code = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';
    throw wrapped;
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok || !json || json.ok === false) {
    const errMsg = json?.error?.message || `HTTP ${res.status}`;
    const errCode = json?.error?.code || 'HTTP_ERROR';
    const err = new Error(errMsg);
    err.code = errCode;
    err.status = res.status;
    err.details = json?.error?.details;
    throw err;
  }
  return json;
}

async function resolveTargetDate(explicitDate) {
  if (explicitDate && typeof explicitDate === 'string') return explicitDate;
  const today = await apiRequest('/api/context/today');
  return today.data.todayKey;
}

function printHelp() {
  console.log(`晨汐日课 (open-one) CLI v${CLI_VERSION} — 经 HTTP API 操作专注看板
当前目标地址: ${BASE_URL}（可通过环境变量 OPEN_ONE_API_URL / OPEN_ONE_API_TOKEN 或 ~/.config/open-one/env 配置）

用法:
  open-one.mjs markers --year YYYY
  open-one.mjs today --compact
  update: --expected-rev <版本号>
  add/update: --time-type scheduled|deadline --time-label HH:mm --reminder-lead 0..1440|-1|null
  open-one.mjs doctor
  open-one.mjs health
  open-one.mjs today [--date YYYY-MM-DD]
  open-one.mjs week [--start YYYY-MM-DD]
  open-one.mjs calendar [--month YYYY-MM] [--year YYYY --month M]
  open-one.mjs library [--kind all|inbox|template] [--query <关键词>] [--include-scheduled]
  open-one.mjs search <关键词> [--types task,summary,habit_checkin,anniversary] [--limit 20] [--offset 0] [--include-drafts] [--include-archived]
  open-one.mjs add <自然语言文本> [--date YYYY-MM-DD|""] [--reference-date YYYY-MM-DD] [--tag #标签] [--duration 30m] [--duration-minutes 30] [--note <备注>] [--remind-at "YYYY-MM-DD HH:mm"] [--mute-reminder] [--subtask <步骤>] [--mit] [--kind inbox|template] [--actor <名>] [--idempotency-key <键>]
  open-one.mjs update <taskId> [--title <标题>] [--done|--undone|--abandon|--reopen] [--date YYYY-MM-DD|null] [--kind inbox|template] [--tag #标签] [--duration 30m] [--time-type scheduled|deadline|flexible] [--time-label <时刻>] [--note <备注>] [--remind-at "YYYY-MM-DD HH:mm"|""] [--snooze-until "YYYY-MM-DD HH:mm"|""] [--add-reminder "YYYY-MM-DD HH:mm"] [--remove-reminder <remId>] [--mute-reminder|--unmute-reminder] [--actor <名>]
  open-one.mjs remind-add <taskId> "YYYY-MM-DD HH:mm" [--snooze] [--label <说明>] [--actor <名>]
  open-one.mjs remind-remove <taskId> <reminderId> [--actor <名>]
  open-one.mjs delete <taskId> [--actor <名>]
  open-one.mjs import-library <itemId> [--date YYYY-MM-DD] [--mit] [--actor <名>]
  open-one.mjs promote-mit <taskId> [--date YYYY-MM-DD] [--actor <名>]
  open-one.mjs clear-mit [--date YYYY-MM-DD] [--actor <名>]
  open-one.mjs add-subtask <taskId> <子任务标题> [--actor <名>]
  open-one.mjs update-subtask <subtaskId> [--title <标题>] [--done|--undone] [--actor <名>]
  open-one.mjs delete-subtask <subtaskId> [--actor <名>]
  open-one.mjs plan [--date YYYY-MM-DD] [--file <json路径>] [--replace] [--actor <名>] [--idempotency-key <键>]
  open-one.mjs summary [--date YYYY-MM-DD] [--feeling <心情>] [--energy <精力>] [--mood <心情或旧状态>] [--highlight <高光>] [--tomorrow-tip <微调>] [--note <正文>] [--draft] [--actor <名>]
    一句话复盘用 --note；高光、明日微调均选填。先回读，已有高光时省略 --highlight，高光为空且需保持为空时传 --highlight ""。
    --feeling: 很不好(very_bad) | 不太好(bad) | 一般(neutral) | 不错(good) | 很好(very_good) | ""
    --energy: 疲惫(low) | 适中(medium) | 充沛(high) | ""
    --mood: 新心情（同 --feeling）；心流专注、平稳推进、略感疲惫、需要休息及 "" 写入旧状态
  open-one.mjs habits [--all] [--date YYYY-MM-DD]
  open-one.mjs habit-add <习惯名称> [--tag #健康习惯] [--period morning|afternoon|evening|any] [--reminder HH:MM] [--reminder-slots "09:00,11:00,12:00"] [--mute-reminder] [--backfill-limit 1] [--actor <名>]
  open-one.mjs habit-update <habitId> [--title <名称>] [--tag #标签] [--period morning|afternoon|evening|any] [--reminder HH:MM] [--reminder-slots "09:00,11:00,12:00"] [--mute-reminder|--unmute-reminder] [--backfill-limit N] [--archive|--unarchive] [--actor <名>]
  open-one.mjs checkin <habitId或名称> [--date YYYY-MM-DD] [--undo] [--backfill] [--force] [--note <备注>] [--actor <名>] [--idempotency-key <键>]
  open-one.mjs anniversaries [--within-days N] [--category birthday|anniversary|countdown|renewal] [--all]
  open-one.mjs anniversary-preview --calendar solar|lunar --month M --day D [--year YYYY] [--leap] [--once] [--category birthday|anniversary|countdown|renewal] [--remind-days 7]
  open-one.mjs anniversary-add <标题> --month M --day D [--year YYYY] [--category birthday|anniversary|countdown|renewal] [--calendar solar|lunar] [--leap] [--once] [--remind-days 7] [--note <备注>] [--actor <名>] [--idempotency-key <键>]
  open-one.mjs anniversary-update <id> [--title <标题>] [--month M] [--day D] [--year YYYY|null] [--category ...] [--calendar solar|lunar] [--leap|--no-leap] [--once|--yearly] [--remind-days N] [--note <备注>] [--archive|--unarchive] [--actor <名>]
  open-one.mjs anniversary-delete <id> [--actor <名>]
  open-one.mjs upcoming [--hours 24] [--limit 10]
  open-one.mjs tags
  open-one.mjs tag-rename <原标签> <目标标签> [--actor <名>]
  open-one.mjs tag-delete <标签> [--replace-with <#兜底标签>] [--actor <名>]
  open-one.mjs notes [--query <关键词>] [--tag <标签>] [--favorite[=false]]
  open-one.mjs note-add <正文> [--tags <标签>…] [--favorite] [--actor <名>] [--idempotency-key <键>]
  open-one.mjs note-update <id> [--body <正文>] [--tags <标签>…|--clear-tags] [--favorite[=false]] [--actor <名>]
  open-one.mjs note-delete <id> [--actor <名>]
  open-one.mjs note-to-task <id> [--actor <名>] [--idempotency-key <键>]
  open-one.mjs activity [--limit 20]`);
}

async function runDoctor() {
  const health = await apiRequest('/api/health');
  let authOk = false;
  let authError = null;
  let todayKey = null;
  let rev = health.rev ?? null;

  try {
    const today = await apiRequest('/api/context/today');
    authOk = true;
    todayKey = today.data?.todayKey ?? null;
    rev = today.rev ?? rev;
  } catch (err) {
    authOk = false;
    authError = {
      code: err?.code || 'AUTH_CHECK_FAILED',
      status: err?.status,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    ok: authOk,
    data: {
      cliVersion: CLI_VERSION,
      nodeVersion: process.version,
      baseUrl: BASE_URL,
      tokenConfigured: Boolean(API_TOKEN),
      health: health.data,
      authOk,
      ...(todayKey ? { todayKey } : {}),
      ...(rev !== null ? { rev } : {}),
      ...(authError ? { authError } : {}),
    },
  };
}

async function applySchedule(flags, payload, create) {
  if (create && flags['time-type'] !== undefined) payload.timeType = flags['time-type'];
  if (create && flags['time-label'] !== undefined) payload.timeLabel = flags['time-label'];
  const lead = flags['reminder-lead'];
  if (lead !== undefined) {
    if (typeof lead !== 'string' || !/^(null|-1|[0-9]+)$/.test(lead) || Number(lead) > 1440) throw new Error('提醒提前分钟无效');
    payload.reminderLeadMinutes = lead === 'null' ? null : Number(lead);
  }
  if (!create && flags['expected-rev'] !== undefined) {
    const rev = flags['expected-rev'];
    if (typeof rev !== 'string' || !/^\d+$/.test(rev)) throw new Error('版本号无效');
    payload.expectedRev = Number(rev);
  }
  if (payload.expectedRev !== undefined || lead !== undefined || (create && (payload.timeType || payload.timeLabel || /只提醒|提醒我|提前.*分钟提醒|[一二三四五六七八九十0-9]点/.test(payload.text)))) {
    const api = await apiRequest('/api/openapi.json');
    const route = create ? api.paths?.['/api/tasks/quick-add']?.post : api.paths?.['/api/tasks/{id}']?.patch;
    const props = route?.requestBody?.content?.['application/json']?.schema?.properties;
    if (!props?.reminderLeadMinutes || (payload.expectedRev !== undefined && !props.expectedRev)) {
      throw Object.assign(new Error('服务不支持请求的任务字段，未写入'), { code: 'UNSUPPORTED_FEATURE' });
    }
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];

  if (flags.version || cmd === 'version') {
    console.log(JSON.stringify({ ok: true, data: { cliVersion: CLI_VERSION, nodeVersion: process.version } }, null, 2));
    return;
  }

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  const actor =
    typeof flags.actor === 'string' && flags.actor.trim() ? flags.actor.trim() : DEFAULT_ACTOR;
  const idempotencyKey =
    typeof flags['idempotency-key'] === 'string' ? flags['idempotency-key'].trim() : undefined;

  let out;

  switch (cmd) {
    case 'doctor': {
      out = await runDoctor();
      console.log(JSON.stringify(out, null, 2));
      if (!out.ok) process.exit(1);
      return;
    }

    case 'health':
      out = await apiRequest('/api/health');
      break;

    case 'markers': {
      out = await apiRequest('/api/calendar/markers?year=' + encodeURIComponent(flags.year ?? ''));
      break;
    }
    case 'today': {
      const date = typeof flags.date === 'string' ? flags.date.trim() : '';
      out = date
        ? await apiRequest(`/api/context/day/${encodeURIComponent(date)}`)
        : await apiRequest('/api/context/today');
      if (flags.compact) {
        const { date, todayKey, mit, tasks, progress, mitStreak } = out.data;
        out.data = { date, todayKey, mit, tasks, progress, mitStreak };
      }
      break;
    }

    case 'week': {
      const start = typeof flags.start === 'string' ? flags.start.trim() : '';
      const q = start ? `?start=${encodeURIComponent(start)}` : '';
      out = await apiRequest(`/api/context/week${q}`);
      break;
    }

    case 'calendar': {
      let year;
      let month;
      const monthFlag = typeof flags.month === 'string' ? flags.month.trim() : '';
      const yearFlag = typeof flags.year === 'string' ? flags.year.trim() : '';

      if (/^\d{4}-\d{2}$/.test(monthFlag)) {
        const parts = monthFlag.split('-').map(Number);
        year = parts[0];
        month = parts[1];
      } else if (yearFlag || monthFlag) {
        const todayKey = await resolveTargetDate(undefined);
        const [defYear, defMonth] = todayKey.split('-').map(Number);
        year = yearFlag ? Number(yearFlag) : defYear;
        month = monthFlag ? Number(monthFlag) : defMonth;
      } else {
        const todayKey = await resolveTargetDate(undefined);
        const [defYear, defMonth] = todayKey.split('-').map(Number);
        year = defYear;
        month = defMonth;
      }

      if (
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      ) {
        throw new Error('用法: open-one.mjs calendar [--month YYYY-MM] [--year YYYY --month M]');
      }
      out = await apiRequest(`/api/calendar?year=${year}&month=${month}`);
      break;
    }

    case 'library': {
      const kind = typeof flags.kind === 'string' ? flags.kind : 'all';
      const query = typeof flags.query === 'string' ? flags.query.trim().toLowerCase() : '';
      const includeScheduled = Boolean(flags['include-scheduled']);
      const ws = await apiRequest('/api/workspace');
      const matches = (item) =>
        !query ||
        item.title.toLowerCase().includes(query) ||
        item.tag.toLowerCase().includes(query) ||
        (item.subtasks || []).some((s) => s.title.toLowerCase().includes(query));

      const library = (ws.data.library || []).filter((item) => {
        if (kind !== 'all' && item.kind !== kind) return false;
        return matches(item);
      });

      const resultData = { kind, query, library };
      if (includeScheduled) {
        const scheduledTasks = [];
        for (const [dateKey, day] of Object.entries(ws.data.days || {})) {
          if (day.mit && matches(day.mit)) {
            scheduledTasks.push({ ...day.mit, date: dateKey, isMit: true });
          }
          for (const t of day.tasks || []) {
            if (matches(t)) {
              scheduledTasks.push({ ...t, date: dateKey, isMit: false });
            }
          }
        }
        scheduledTasks.sort(
          (a, b) => b.date.localeCompare(a.date) || Number(b.isMit) - Number(a.isMit),
        );
        resultData.scheduledTasks = scheduledTasks.slice(0, 50);
        resultData.scheduledHasMore = scheduledTasks.length > 50;
      }

      out = { ok: true, rev: ws.rev, data: resultData };
      break;
    }

    case 'search': {
      const query = positionals.slice(1).join(' ').trim();
      if (!query) {
        throw new Error(
          '用法: open-one.mjs search <关键词> [--types task,summary,habit_checkin] [--limit 20] [--offset 0] [--include-drafts] [--include-archived]',
        );
      }
      const qs = new URLSearchParams({ q: query });
      if (typeof flags.types === 'string' && flags.types.trim()) {
        qs.set('types', flags.types.trim());
      }
      if (flags['include-drafts'] === true) qs.set('includeDrafts', 'true');
      if (flags['include-archived'] === true) qs.set('includeArchived', 'true');
      if (typeof flags.limit === 'string') {
        const lim = Number(flags.limit);
        if (!Number.isInteger(lim) || lim < 1 || lim > 50) {
          throw new Error('--limit 必须为 1-50 的整数');
        }
        qs.set('limit', String(lim));
      }
      if (typeof flags.offset === 'string') {
        const off = Number(flags.offset);
        if (!Number.isInteger(off) || off < 0) {
          throw new Error('--offset 必须为 >= 0 的整数');
        }
        qs.set('offset', String(off));
      }
      out = await apiRequest(`/api/search?${qs.toString()}`);
      break;
    }

    case 'add': {
      const text = positionals.slice(1).join(' ').trim();
      if (!text) throw new Error('用法: open-one.mjs add <自然语言任务文本>');
      const payload = {
        text,
        source: 'skill',
        actor,
      };
      if (typeof flags.tag === 'string') payload.defaultTag = flags.tag;
      if (typeof flags.duration === 'string') payload.duration = flags.duration;
      if (typeof flags['duration-minutes'] === 'string') {
        const mins = Number(flags['duration-minutes']);
        if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
          throw new Error('--duration-minutes 必须为 1-1440 的整数');
        }
        payload.durationMinutes = mins;
      }
      if (typeof flags.note === 'string') payload.note = flags.note;
      if (typeof flags['remind-at'] === 'string') payload.remindAt = flags['remind-at'];
      if (flags['mute-reminder'] === true) payload.reminderEnabled = false;
      if (Array.isArray(flags.subtask) && flags.subtask.length > 0) {
        payload.subtasks = flags.subtask.map((s) => String(s).trim()).filter(Boolean);
      }
      if (typeof flags.date === 'string') payload.targetDate = flags.date;
      if (typeof flags['reference-date'] === 'string' && flags['reference-date'].trim()) {
        payload.referenceDate = flags['reference-date'].trim();
      }
      if (flags.mit === true) payload.asMit = true;
      if (typeof flags.kind === 'string') payload.libraryKind = flags.kind;
      if (idempotencyKey) payload.clientRequestId = idempotencyKey;

      await applySchedule(flags, payload, true);
      out = await apiRequest('/api/tasks/quick-add', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
      break;
    }

    case 'update': {
      const taskId = positionals[1];
      if (!taskId) throw new Error('用法: open-one.mjs update <taskId> [选项]');
      const statusFlagCount = [flags.done, flags.undone, flags.abandon, flags.reopen].filter(
        (v) => v === true,
      ).length;
      if (statusFlagCount > 1) {
        throw new Error('不能同时传入多个状态标志（--done / --undone / --abandon / --reopen 只能选其一）');
      }
      const payload = { source: 'skill', actor };
      await applySchedule(flags, payload, false);
      let hasChange = 'reminderLeadMinutes' in payload;
      if (typeof flags.title === 'string') {
        payload.title = flags.title;
        hasChange = true;
      }
      if (typeof flags.tag === 'string') {
        payload.tag = flags.tag;
        hasChange = true;
      }
      if (typeof flags.duration === 'string') {
        payload.duration = flags.duration;
        hasChange = true;
      }
      if (typeof flags['time-type'] === 'string') {
        payload.timeType = flags['time-type'];
        hasChange = true;
      }
      if (typeof flags['time-label'] === 'string') {
        payload.timeLabel = flags['time-label'];
        hasChange = true;
      }
      if (typeof flags.note === 'string') {
        payload.note = flags.note;
        hasChange = true;
      }
      if (typeof flags['remind-at'] === 'string') {
        payload.remindAt = flags['remind-at'] === 'null' ? null : flags['remind-at'];
        hasChange = true;
      }
      if (typeof flags['snooze-until'] === 'string') {
        payload.snoozedUntil = flags['snooze-until'] === 'null' ? null : flags['snooze-until'];
        hasChange = true;
      }
      if (typeof flags['add-reminder'] === 'string' && flags['add-reminder'].trim()) {
        payload.addReminder = {
          remindAt: flags['add-reminder'].trim(),
          kind: flags.snooze === true ? 'snooze' : 'custom',
          ...(typeof flags.label === 'string' && flags.label.trim()
            ? { label: flags.label.trim() }
            : {}),
        };
        hasChange = true;
      }
      if (Array.isArray(flags['remove-reminder']) && flags['remove-reminder'].length > 0) {
        payload.removeReminderIds = flags['remove-reminder']
          .map((s) => String(s).trim())
          .filter(Boolean);
        hasChange = true;
      }
      if (flags['mute-reminder'] === true && flags['unmute-reminder'] === true) {
        throw new Error('不能同时传入 --mute-reminder 与 --unmute-reminder');
      }
      if (flags['mute-reminder'] === true) {
        payload.reminderEnabled = false;
        hasChange = true;
      }
      if (flags['unmute-reminder'] === true) {
        payload.reminderEnabled = true;
        hasChange = true;
      }
      if (typeof flags.date === 'string') {
        payload.date = flags.date === 'null' || flags.date === '' ? null : flags.date;
        hasChange = true;
      }
      if (typeof flags.kind === 'string') {
        payload.libraryKind = flags.kind === 'null' || flags.kind === '' ? null : flags.kind;
        hasChange = true;
      }
      if (flags.done === true) {
        payload.completed = true;
        hasChange = true;
      }
      if (flags.undone === true) {
        payload.completed = false;
        hasChange = true;
      }
      if (flags.abandon === true) {
        payload.status = 'abandoned';
        hasChange = true;
      }
      if (flags.reopen === true) {
        payload.status = 'pending';
        hasChange = true;
      }
      if (!hasChange) {
        throw new Error('update 至少需要提供一个更新字段（如 --title、--done、--abandon、--date、--tag）');
      }

      out = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        body: payload,
      });
      break;
    }

    case 'remind-add': {
      const taskId = positionals[1];
      const remindAt = positionals[2];
      if (!taskId || !remindAt) {
        throw new Error(
          '用法: open-one.mjs remind-add <taskId> "YYYY-MM-DD HH:mm" [--snooze] [--label <说明>]',
        );
      }
      const payload = {
        remindAt: remindAt.trim(),
        kind: flags.snooze === true ? 'snooze' : 'custom',
        ...(typeof flags.label === 'string' && flags.label.trim()
          ? { label: flags.label.trim() }
          : {}),
        source: 'skill',
        actor,
      };
      out = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/reminders`, {
        method: 'POST',
        body: payload,
      });
      break;
    }

    case 'remind-remove': {
      const taskId = positionals[1];
      const reminderId = positionals[2];
      if (!taskId || !reminderId) {
        throw new Error('用法: open-one.mjs remind-remove <taskId> <reminderId>');
      }
      const q = `?source=skill&actor=${encodeURIComponent(actor)}`;
      out = await apiRequest(
        `/api/tasks/${encodeURIComponent(taskId)}/reminders/${encodeURIComponent(reminderId)}${q}`,
        { method: 'DELETE' },
      );
      break;
    }

    case 'delete': {
      const taskId = positionals[1];
      if (!taskId) throw new Error('用法: open-one.mjs delete <taskId>');
      const q = `?source=skill&actor=${encodeURIComponent(actor)}`;
      out = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}${q}`, {
        method: 'DELETE',
      });
      break;
    }

    case 'import-library': {
      const itemId = positionals[1];
      if (!itemId) {
        throw new Error('用法: open-one.mjs import-library <itemId> [--date YYYY-MM-DD] [--mit]');
      }
      const payload = {
        asMit: flags.mit === true,
        source: 'skill',
        actor,
      };
      if (typeof flags.date === 'string' && flags.date.trim()) {
        payload.targetDate = flags.date.trim();
      }
      out = await apiRequest(`/api/library/${encodeURIComponent(itemId)}/import`, {
        method: 'POST',
        body: payload,
      });
      break;
    }

    case 'promote-mit': {
      const taskId = positionals[1];
      if (!taskId) throw new Error('用法: open-one.mjs promote-mit <taskId> [--date YYYY-MM-DD]');
      const payload = { source: 'skill', actor };
      if (typeof flags.date === 'string' && flags.date) payload.targetDate = flags.date;
      out = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/promote-mit`, {
        method: 'POST',
        body: payload,
      });
      break;
    }

    case 'clear-mit': {
      const targetDate = await resolveTargetDate(flags.date);
      const q = `?source=skill&actor=${encodeURIComponent(actor)}`;
      out = await apiRequest(`/api/days/${encodeURIComponent(targetDate)}/mit${q}`, {
        method: 'DELETE',
      });
      break;
    }

    case 'add-subtask': {
      const taskId = positionals[1];
      const title = positionals.slice(2).join(' ').trim();
      if (!taskId || !title) throw new Error('用法: open-one.mjs add-subtask <taskId> <子任务标题>');
      out = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/subtasks`, {
        method: 'POST',
        body: { title, source: 'skill', actor },
      });
      break;
    }

    case 'update-subtask': {
      const subtaskId = positionals[1];
      if (!subtaskId) {
        throw new Error('用法: open-one.mjs update-subtask <subtaskId> [--title <标题>] [--done|--undone]');
      }
      if (flags.done === true && flags.undone === true) {
        throw new Error('不能同时传入 --done 与 --undone');
      }
      const payload = { source: 'skill', actor };
      if (typeof flags.title === 'string') payload.title = flags.title;
      if (flags.done === true) payload.done = true;
      if (flags.undone === true) payload.done = false;
      if (payload.title === undefined && payload.done === undefined) {
        throw new Error('update-subtask 至少需要传入 --title、--done 或 --undone 之一');
      }
      out = await apiRequest(`/api/subtasks/${encodeURIComponent(subtaskId)}`, {
        method: 'PATCH',
        body: payload,
      });
      break;
    }

    case 'delete-subtask': {
      const subtaskId = positionals[1];
      if (!subtaskId) throw new Error('用法: open-one.mjs delete-subtask <subtaskId>');
      const q = `?source=skill&actor=${encodeURIComponent(actor)}`;
      out = await apiRequest(`/api/subtasks/${encodeURIComponent(subtaskId)}${q}`, {
        method: 'DELETE',
      });
      break;
    }

    case 'plan': {
      const rawJson =
        typeof flags.file === 'string'
          ? fs.readFileSync(flags.file, 'utf8')
          : await readStdinText();
      if (!rawJson) {
        throw new Error('用法: 通过 --file <json路径> 或 stdin 传入当日规划 JSON');
      }
      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch (err) {
        throw new Error(`规划 JSON 格式无效：${err instanceof Error ? err.message : String(err)}`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('规划 JSON 必须为对象（支持 mit 与 tasks 字段）');
      }
      const targetDate = await resolveTargetDate(flags.date || parsed.date);
      const payload = {
        ...parsed,
        source: parsed.source || 'skill',
        actor: parsed.actor || actor,
        ...(flags.replace === true ? { replaceExisting: true } : {}),
        ...(idempotencyKey ? { clientRequestId: idempotencyKey } : {}),
      };
      delete payload.date;

      out = await apiRequest(`/api/days/${encodeURIComponent(targetDate)}/plan`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
      break;
    }

    case 'summary': {
      const payload = {
        source: 'skill',
        actor,
        saved: flags.draft === true ? false : true,
      };
      if (flags.mood !== undefined) {
        if (typeof flags.mood !== 'string') throw new Error('--mood 缺少参数');
        const feeling = findSummaryLevel(flags.mood, FEELING_LABELS);
        if (feeling) {
          if (flags.feeling !== undefined) throw new Error('请只用 --feeling 或 --mood 指定新心情');
          payload.feeling = feeling;
        } else {
          payload.mood = flags.mood;
        }
      }
      for (const [field, labels] of [['feeling', FEELING_LABELS], ['energy', ENERGY_LABELS]]) {
        if (flags[field] === undefined) continue;
        const value = findSummaryLevel(flags[field], labels);
        if (value === undefined) throw new Error(`--${field} 需要合法的中文档位、编码或空串，详见 --help`);
        payload[field] = value;
      }
      if (typeof flags.highlight === 'string') payload.highlight = flags.highlight;
      if (typeof flags['tomorrow-tip'] === 'string') payload.tomorrowTip = flags['tomorrow-tip'];
      if (typeof flags.note === 'string') payload.note = flags.note;

      const newFields = ['feeling', 'energy'].filter((field) => field in payload);
      if (newFields.length > 0) {
        // Older servers silently strip these fields, then still save the rest of the request.
        const openapi = await apiRequest('/api/openapi.json');
        const properties = openapi.paths?.['/api/days/{date}/summary']?.put
          ?.requestBody?.content?.['application/json']?.schema?.properties;
        const unsupported = newFields.filter((field) => !properties?.[field]);
        if (unsupported.length > 0) {
          const err = new Error(`后端不支持每日复盘字段 ${unsupported.join('、')}；请升级后端，未执行写入`);
          err.code = 'UNSUPPORTED_FEATURE';
          throw err;
        }
      }

      const targetDate = await resolveTargetDate(flags.date);
      out = await apiRequest(`/api/days/${encodeURIComponent(targetDate)}/summary`, {
        method: 'PUT',
        body: payload,
      });
      const unconfirmed = newFields.filter((field) => out.data?.[field] !== payload[field]);
      if (unconfirmed.length > 0) {
        const err = new Error(`后端未确认复盘字段 ${unconfirmed.join('、')}；其他字段可能已保存，请先回读复盘再决定是否补写`);
        err.code = 'UNCONFIRMED_WRITE';
        throw err;
      }
      break;
    }

    case 'habits': {
      const qs = new URLSearchParams();
      if (flags.all === true) qs.set('includeArchived', 'true');
      if (typeof flags.date === 'string' && flags.date.trim()) qs.set('date', flags.date.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      out = await apiRequest(`/api/habits${suffix}`);
      break;
    }

    case 'habit-add': {
      const title = positionals.slice(1).join(' ').trim();
      if (!title) throw new Error('用法: open-one.mjs habit-add <习惯名称> [--tag #健康习惯] [--reminder 12:00]');
      const payload = { title, source: 'skill', actor };
      if (typeof flags.tag === 'string') payload.tag = flags.tag;
      if (typeof flags.period === 'string') payload.targetPeriod = flags.period;
      if (typeof flags.reminder === 'string') payload.reminderTime = flags.reminder;
      if (typeof flags['reminder-slots'] === 'string') {
        payload.reminderSlots = flags['reminder-slots']
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if (flags['mute-reminder'] === true) payload.reminderEnabled = false;
      if (typeof flags['backfill-limit'] === 'string') {
        const lim = Number(flags['backfill-limit']);
        if (!Number.isInteger(lim) || lim < 0 || lim > 31) {
          throw new Error('--backfill-limit 必须为 0-31 的整数');
        }
        payload.monthlyBackfillLimit = lim;
      }
      out = await apiRequest('/api/habits', {
        method: 'POST',
        body: payload,
      });
      break;
    }

    case 'habit-update': {
      const habitId = positionals[1];
      if (!habitId) throw new Error('用法: open-one.mjs habit-update <habitId> [选项]');
      if (flags.archive === true && flags.unarchive === true) {
        throw new Error('不能同时传入 --archive 与 --unarchive');
      }
      const payload = { source: 'skill', actor };
      let hasChange = false;
      if (typeof flags.title === 'string') {
        payload.title = flags.title;
        hasChange = true;
      }
      if (typeof flags.tag === 'string') {
        payload.tag = flags.tag;
        hasChange = true;
      }
      if (typeof flags.period === 'string') {
        payload.targetPeriod = flags.period;
        hasChange = true;
      }
      if (typeof flags.reminder === 'string') {
        payload.reminderTime = flags.reminder;
        hasChange = true;
      }
      if (typeof flags['reminder-slots'] === 'string') {
        payload.reminderSlots = flags['reminder-slots']
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        hasChange = true;
      }
      if (flags['mute-reminder'] === true && flags['unmute-reminder'] === true) {
        throw new Error('不能同时传入 --mute-reminder 与 --unmute-reminder');
      }
      if (flags['mute-reminder'] === true) {
        payload.reminderEnabled = false;
        hasChange = true;
      }
      if (flags['unmute-reminder'] === true) {
        payload.reminderEnabled = true;
        hasChange = true;
      }
      if (typeof flags['backfill-limit'] === 'string') {
        const lim = Number(flags['backfill-limit']);
        if (!Number.isInteger(lim) || lim < 0 || lim > 31) {
          throw new Error('--backfill-limit 必须为 0-31 的整数');
        }
        payload.monthlyBackfillLimit = lim;
        hasChange = true;
      }
      if (flags.archive === true) {
        payload.archived = true;
        hasChange = true;
      }
      if (flags.unarchive === true) {
        payload.archived = false;
        hasChange = true;
      }
      if (!hasChange) {
        throw new Error('habit-update 至少需要提供一个更新字段（如 --title、--reminder、--archive）');
      }
      out = await apiRequest(`/api/habits/${encodeURIComponent(habitId)}`, {
        method: 'PATCH',
        body: payload,
      });
      break;
    }

    case 'checkin': {
      const target = positionals.slice(1).join(' ').trim();
      if (!target) {
        throw new Error(
          '用法: open-one.mjs checkin <habitId或习惯名称> [--date YYYY-MM-DD] [--undo] [--force] [--note <备注>] [--idempotency-key <键>]',
        );
      }
      const isHabitId = target.startsWith('hab_');
      const payload = {
        ...(isHabitId ? { habitId: target } : { title: target }),
        done: flags.undo === true ? false : true,
        source: 'skill',
        actor,
      };
      if (typeof flags.date === 'string' && flags.date.trim()) payload.date = flags.date.trim();
      if (flags.backfill === true) payload.isBackfill = true;
      if (flags.force === true) payload.force = true;
      if (typeof flags.note === 'string') payload.note = flags.note;
      if (idempotencyKey) payload.clientRequestId = idempotencyKey;

      out = await apiRequest('/api/habits/checkin', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
      break;
    }

    case 'anniversaries': {
      const qs = new URLSearchParams();
      if (flags.all === true) qs.set('includeArchived', 'true');
      if (typeof flags.category === 'string' && flags.category.trim()) {
        qs.set('category', flags.category.trim());
      }
      if (typeof flags['within-days'] === 'string') {
        const d = Number(flags['within-days']);
        if (!Number.isInteger(d) || d < 0 || d > 366) {
          throw new Error('--within-days 必须为 0-366 的整数');
        }
        qs.set('withinDays', String(d));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      out = await apiRequest(`/api/anniversaries${suffix}`);
      break;
    }

    case 'anniversary-add': {
      const title = positionals.slice(1).join(' ').trim();
      const month = Number(flags.month);
      const day = Number(flags.day);
      if (!title || !Number.isInteger(month) || !Number.isInteger(day)) {
        throw new Error(
          '用法: open-one.mjs anniversary-add <标题> --month M --day D [--year YYYY] [--calendar solar|lunar] [--category birthday|anniversary|countdown|renewal]',
        );
      }
      const payload = {
        title,
        month,
        day,
        source: 'skill',
        actor,
      };
      if (typeof flags.year === 'string' && flags.year.trim()) {
        payload.year = Number(flags.year);
      }
      if (typeof flags.category === 'string') payload.category = flags.category;
      if (typeof flags.calendar === 'string') payload.calendarType = flags.calendar;
      if (flags.leap === true) payload.isLeapMonth = true;
      if (flags.once === true) payload.repeat = 'none';
      if (typeof flags['remind-days'] === 'string') {
        payload.remindDaysBefore = Number(flags['remind-days']);
      }
      if (typeof flags.note === 'string') payload.note = flags.note;
      if (idempotencyKey) payload.clientRequestId = idempotencyKey;

      out = await apiRequest('/api/anniversaries', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
      break;
    }

    case 'anniversary-update': {
      const id = positionals[1];
      if (!id) throw new Error('用法: open-one.mjs anniversary-update <anniversaryId> [选项]');
      if (flags.archive === true && flags.unarchive === true) {
        throw new Error('不能同时传入 --archive 与 --unarchive');
      }
      const payload = { source: 'skill', actor };
      let hasChange = false;
      if (typeof flags.title === 'string') {
        payload.title = flags.title;
        hasChange = true;
      }
      if (typeof flags.category === 'string') {
        payload.category = flags.category;
        hasChange = true;
      }
      if (typeof flags.calendar === 'string') {
        payload.calendarType = flags.calendar;
        hasChange = true;
      }
      if (typeof flags.year === 'string') {
        payload.year = flags.year === 'null' || flags.year === '' ? null : Number(flags.year);
        hasChange = true;
      }
      if (typeof flags.month === 'string') {
        payload.month = Number(flags.month);
        hasChange = true;
      }
      if (typeof flags.day === 'string') {
        payload.day = Number(flags.day);
        hasChange = true;
      }
      if (flags.leap === true) {
        payload.isLeapMonth = true;
        hasChange = true;
      }
      if (flags['no-leap'] === true) {
        payload.isLeapMonth = false;
        hasChange = true;
      }
      if (flags.once === true) {
        payload.repeat = 'none';
        hasChange = true;
      }
      if (flags.yearly === true) {
        payload.repeat = 'yearly';
        hasChange = true;
      }
      if (typeof flags['remind-days'] === 'string') {
        payload.remindDaysBefore = Number(flags['remind-days']);
        hasChange = true;
      }
      if (typeof flags.note === 'string') {
        payload.note = flags.note;
        hasChange = true;
      }
      if (flags.archive === true) {
        payload.archived = true;
        hasChange = true;
      }
      if (flags.unarchive === true) {
        payload.archived = false;
        hasChange = true;
      }
      if (!hasChange) {
        throw new Error('anniversary-update 至少需要提供一个更新字段');
      }
      out = await apiRequest(`/api/anniversaries/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      });
      break;
    }

    case 'anniversary-preview': {
      const calendarType = typeof flags.calendar === 'string' ? flags.calendar : 'solar';
      const month = Number(flags.month);
      const day = Number(flags.day);
      if (!Number.isInteger(month) || !Number.isInteger(day)) {
        throw new Error(
          '用法: open-one.mjs anniversary-preview --calendar solar|lunar --month M --day D [--year YYYY] [--leap] [--once] [--category birthday|anniversary|countdown|renewal] [--remind-days 7]',
        );
      }
      const sp = new URLSearchParams({
        calendarType,
        month: String(month),
        day: String(day),
        isLeapMonth: flags.leap === true ? 'true' : 'false',
        repeat: flags.once === true ? 'none' : 'yearly',
        category: typeof flags.category === 'string' ? flags.category : 'anniversary',
        remindDaysBefore: typeof flags['remind-days'] === 'string' ? flags['remind-days'] : '7',
      });
      if (typeof flags.year === 'string' && flags.year.trim()) {
        sp.set('year', flags.year.trim());
      }
      out = await apiRequest(`/api/anniversaries/preview?${sp.toString()}`);
      break;
    }

    case 'upcoming': {
      const hours = typeof flags.hours === 'string' ? Number(flags.hours) : 24;
      const limit = typeof flags.limit === 'string' ? Number(flags.limit) : 10;
      const safeHours = Number.isFinite(hours) && hours > 0 ? Math.min(72, Math.round(hours)) : 24;
      const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(50, Math.round(limit)) : 10;
      out = await apiRequest(`/api/reminders/upcoming?hours=${safeHours}&limit=${safeLimit}`);
      break;
    }

    case 'anniversary-delete': {
      const id = positionals[1];
      if (!id) throw new Error('用法: open-one.mjs anniversary-delete <anniversaryId>');
      const q = `?source=skill&actor=${encodeURIComponent(actor)}`;
      out = await apiRequest(`/api/anniversaries/${encodeURIComponent(id)}${q}`, {
        method: 'DELETE',
      });
      break;
    }

    case 'tags': {
      out = await apiRequest('/api/tags');
      break;
    }

    case 'tag-rename': {
      const fromTag = positionals[1];
      const toTag = positionals[2];
      if (!fromTag || !toTag) {
        throw new Error('用法: open-one.mjs tag-rename <原标签> <目标标签> [--actor <名>]');
      }
      out = await apiRequest('/api/tags/rename', {
        method: 'POST',
        body: {
          fromTag,
          toTag,
          source: 'skill',
          actor,
        },
      });
      break;
    }

    case 'tag-delete': {
      const tag = positionals[1];
      if (!tag) {
        throw new Error('用法: open-one.mjs tag-delete <标签> [--replace-with <#兜底标签>] [--actor <名>]');
      }
      const replacementTag =
        typeof flags['replace-with'] === 'string' ? flags['replace-with'] : '';
      out = await apiRequest('/api/tags/delete', {
        method: 'POST',
        body: {
          tag,
          replacementTag,
          source: 'skill',
          actor,
        },
      });
      break;
    }

    case 'notes': {
      const query = new URLSearchParams();
      if (typeof flags.query === 'string') query.set('q', flags.query);
      if (typeof flags.tag === 'string') query.set('tag', flags.tag);
      if (typeof flags.favorite === 'boolean') query.set('favorite', String(flags.favorite));
      const suffix = query.size ? `?${query}` : '';
      out = await apiRequest(`/api/notes${suffix}`);
      break;
    }

    case 'note-add': {
      const body = positionals.slice(1).join(' ').trim();
      if (!body) throw new Error('用法: open-one.mjs note-add <正文>');
      out = await apiRequest('/api/notes', {
        method: 'POST',
        body: {
          body,
          tags: flags.tags,
          favorite: flags.favorite,
          source: 'skill',
          actor,
          clientRequestId: idempotencyKey || undefined,
        },
        idempotencyKey,
      });
      break;
    }

    case 'note-update': {
      const id = positionals[1];
      if (!id) throw new Error('用法: open-one.mjs note-update <id> [选项]');
      if (flags['clear-tags'] === true && flags.tags !== undefined) {
        throw new Error('不能同时传入 --tags 与 --clear-tags');
      }
      const body = typeof flags.body === 'string' ? flags.body : undefined;
      const tags = flags['clear-tags'] === true ? [] : flags.tags;
      const favorite = flags.favorite;
      if (body === undefined && tags === undefined && favorite === undefined) {
        throw new Error('note-update 至少需要提供 --body、--tags、--clear-tags 或 --favorite 之一');
      }
      out = await apiRequest(`/api/notes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { body, tags, favorite, source: 'skill', actor },
      });
      break;
    }

    case 'note-delete': {
      const id = positionals[1];
      if (!id) throw new Error('用法: open-one.mjs note-delete <id>');
      const query = new URLSearchParams({ source: 'skill', actor });
      out = await apiRequest(`/api/notes/${encodeURIComponent(id)}?${query}`, { method: 'DELETE' });
      break;
    }

    case 'note-to-task': {
      const id = positionals[1];
      if (!id) throw new Error('用法: open-one.mjs note-to-task <id>');
      out = await apiRequest(`/api/notes/${encodeURIComponent(id)}/to-task`, {
        method: 'POST',
        body: { source: 'skill', actor, clientRequestId: idempotencyKey || undefined },
        idempotencyKey,
      });
      break;
    }

    case 'activity': {
      const limit = typeof flags.limit === 'string' ? Number(flags.limit) : 20;
      const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(200, Math.round(limit)) : 20;
      out = await apiRequest(`/api/activity?limit=${safeLimit}`);
      break;
    }

    default:
      throw new Error(`未知子命令 "${cmd}"，运行 open-one.mjs --help 查看用法`);
  }

  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  const errorPayload = {
    ok: false,
    error: {
      code: err?.code || 'CLI_ERROR',
      message: err instanceof Error ? err.message : String(err),
      ...(err?.status ? { status: err.status } : {}),
      ...(err?.details ? { details: err.details } : {}),
    },
  };
  console.error(JSON.stringify(errorPayload, null, 2));
  process.exit(1);
});
