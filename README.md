# open-one-skills

Agent skills for **晨汐日课 (open-one)** — a Bot-first personal focus board, daily habit tracker, anniversary tracker & 0-Token Webhook reminder hub.

All skills operate strictly over the `open-one` HTTP REST API (or optional Streamable HTTP MCP endpoint) with zero third-party npm dependencies.

## Available Skills

| Skill | Path | Runtime Requirement |
| --- | --- | --- |
| `open-one-focus` | [`skills/open-one-focus/SKILL.md`](skills/open-one-focus/SKILL.md) + [`scripts/open-one.mjs`](skills/open-one-focus/scripts/open-one.mjs) | Node.js `>= 22.0.0` (zero dependencies) |

## Quick Install / Upgrade

Install or refresh globally into your AI agent / CLI skills directory via [`skills`](https://github.com/vercel-labs/skills):

```bash
npx skills add fanaigc/open-one-skills --skill open-one-focus -g
```

Or clone directly into any `agentskills.io`-compatible skills directory (for example `~/.agents/skills/` or `~/.hermes/skills/`):

```bash
git clone https://github.com/fanaigc/open-one-skills.git /tmp/open-one-skills
rm -rf ~/.agents/skills/open-one-focus
cp -R /tmp/open-one-skills/skills/open-one-focus ~/.agents/skills/open-one-focus
rm -rf /tmp/open-one-skills
```

## Configuration

Point the skill to your running `open-one` server using **either** environment variables or a standalone config file (environment variables always take precedence):

### Option 1: Environment variables (recommended for bots & containers)

```bash
export OPEN_ONE_API_URL="http://<YOUR_SERVER_HOST>:3001"
# Optional: set only if your server enables Bearer token auth.
# For daily AI assistants, prefer a restricted safe-write token (blocks physical deletes, replaceExisting, force backfill, raising backfill limits & global reminder settings).
export OPEN_ONE_API_TOKEN=""
```

### Option 2: Standalone config file (`~/.config/open-one/env`)

```bash
mkdir -p ~/.config/open-one
cat > ~/.config/open-one/env << 'ENV'
OPEN_ONE_API_URL="http://<YOUR_SERVER_HOST>:3001"
OPEN_ONE_API_TOKEN=""
ENV
chmod 600 ~/.config/open-one/env
```

> **Credential isolation**: If `OPEN_ONE_API_URL` or `OPEN_ONE_API_TOKEN` is set explicitly in the process environment, `open-one.mjs` will never inherit `OPEN_ONE_API_TOKEN` from fallback files. Set `OPEN_ONE_NO_DOTENV=1` to disable all file fallbacks.

## Verify Connectivity

Run from the installed `open-one-focus` directory:

```bash
node scripts/open-one.mjs doctor
node scripts/open-one.mjs today
node scripts/open-one.mjs upcoming --hours 24
node scripts/open-one.mjs search "关键词"
```

## Supported CLI Commands (34)

| Category | Commands |
| --- | --- |
| Diagnostics & Read | `doctor`, `health`, `today`, `week`, `calendar`, `library` (`--include-scheduled`), `search` (cross-domain search), `upcoming` (next reminder plan preview), `activity` |
| Task, Abandon & MIT Management | `add` (`--duration-minutes`, `--subtask`, `--note`, `--remind-at`, `--mute-reminder`), `update` (`--done`, `--undone`, `--abandon`, `--reopen`, `--note`, `--remind-at`, `--snooze-until`, `--add-reminder`, `--remove-reminder`, `--mute-reminder`), `remind-add` (`--snooze`, `--label`), `remind-remove`, `delete`, `promote-mit`, `clear-mit`, `plan` |
| Library & Subtasks | `import-library`, `add-subtask`, `update-subtask`, `delete-subtask` |
| Daily Habits & Check-ins | `habits`, `habit-add`, `habit-update` (`--reminder-slots`, `--mute-reminder`), `checkin` (`--undo`, `--force`, `--note`, `--idempotency-key`) |
| Anniversaries (Solar / Lunar) | `anniversaries`, `anniversary-preview` (read-only solar/lunar conversion & next date), `anniversary-add`, `anniversary-update`, `anniversary-delete` |
| Tag Aggregation | `tags`, `tag-rename` (atomic rename/merge), `tag-delete` (`--replace-with`) |
| Daily Reflection | `summary` (confirm in chat before writing) |

Run `node scripts/open-one.mjs --help` for full options and examples.

## Optional: Streamable HTTP MCP

If your agent host natively supports Streamable HTTP MCP, you can also attach:

- Endpoint: `POST http://<YOUR_SERVER_HOST>:3001/mcp` (JSON-RPC 2.0, **15 tools**: 5 read-only including `search_all`, 10 write including `manage_habit`, `checkin_habit`, `manage_tag` & `manage_anniversary`)
- Keep `skills/open-one-focus/SKILL.md` enabled alongside MCP for workflow guardrails (three task outcomes — completed / reversible abandoned with MIT auto-vacate / physical delete, separated multi-reminders & non-overwriting snooze, three distinct streak definitions, Webhook vs Bot morning digest dedupe, solar/lunar correction vs conversion, idempotency keys, read-after-write verification, confirmation before destructive operations, and confirmed evening shutdown).

## License

[MIT](LICENSE)
