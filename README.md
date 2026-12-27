# open-one-skills

Agent skills for **晨汐日课 (open-one)** — a Bot-first personal focus board, idea journal, daily reflection archive, habit tracker, anniversary tracker & 0-Token Webhook reminder hub.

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

For manual installation, copy the **entire** `skills/open-one-focus/` directory, including [the operations reference](skills/open-one-focus/references/operations.md) and the CLI. Back up your existing skill outside the discovery path before replacing it. Reload the host, then run `node scripts/open-one.mjs version` from the installed skill directory and check for **0.12.0**. Upgrade the server first; restore the backup if the server lacks the new fields.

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

## What’s new in v0.12.0

- Use `today --compact` to locate the current task and `update <id> --done --expected-rev <rev>` to guard against stale context. On conflict, reread before acting. The receipt distinguishes ordinary tasks from MITs and reports whether completion changed.
- For an exact reminder, use `add "拿酱油" --date "$DAY" --time-type scheduled --time-label 15:30 --reminder-lead 0 --idempotency-key "$KEY"` with a confirmed future date and a stable unique key. Do not also add a custom reminder for that instant. Verify the schedule with `upcoming`; a preview is not a delivery receipt.
- MCP discovery now includes `get_calendar_markers`, `preview_reminders`, `preview_anniversary` and `list_activity`. Check `tools/list` before writing; older servers may silently ignore unknown fields.

## What’s new in v0.11.1

A daily reflection can be just one sentence, a mood or an energy level. Keep the original wording in `note`. Highlights and tomorrow’s adjustments are optional, not a questionnaire. When quoting an idea, append it to the reflection body and keep the source note intact. Read the target day first and confirm changes before writing.

## Mood and energy (v0.11.0)

Daily reflections now have two independent, optional fields. With a compatible server, use `summary --feeling` for mood (`very_bad`, `bad`, `neutral`, `good`, `very_good`) and `--energy` for energy (`low`, `medium`, `high`). The CLI also accepts the corresponding Chinese labels. MCP uses `save_daily_summary` with `feeling` and `energy`.

Read the day first and confirm changes with the user. Omit unchanged fields; pass an empty string to clear one. Never infer either value from task performance or historical status. Legacy `--mood` values still refer to the original status; use `--feeling ""` to clear the new mood. Upgrade the server before using the new fields.

## Idea notes and reflection search

Capture an idea without creating a task. Use `notes --query "<keyword>"` to find it, then `note-to-task` only when you want an inbox task. Conversion preserves the original note. Creation and conversion accept distinct, stable `--idempotency-key` values for retries. Only full access permits deletion. These commands require a server with `/api/notes` support.

For past reflections, use `search "<keyword>" --types summary` and read the complete entry with `today --date YYYY-MM-DD`. Drafts are excluded unless you pass `--include-drafts`. Idea notes are searched separately.

## Supported CLI Commands (40)

| Category | Commands |
| --- | --- |
| Diagnostics & Read | `doctor`, `health`, `today`, `week`, `calendar`, `markers`, `library` (`--include-scheduled`), `search` (cross-domain search), `upcoming` (next reminder plan preview), `activity` |
| Task, Abandon & MIT Management | `add` (`--duration-minutes`, `--subtask`, `--note`, `--remind-at`, `--mute-reminder`), `update` (`--done`, `--undone`, `--abandon`, `--reopen`, `--note`, `--remind-at`, `--snooze-until`, `--add-reminder`, `--remove-reminder`, `--mute-reminder`), `remind-add` (`--snooze`, `--label`), `remind-remove`, `delete`, `promote-mit`, `clear-mit`, `plan` |
| Library & Subtasks | `import-library`, `add-subtask`, `update-subtask`, `delete-subtask` |
| Daily Habits & Check-ins | `habits`, `habit-add`, `habit-update` (`--reminder-slots`, `--mute-reminder`), `checkin` (`--undo`, `--force`, `--note`, `--idempotency-key`) |
| Anniversaries (Solar / Lunar) | `anniversaries`, `anniversary-preview` (read-only solar/lunar conversion & next date), `anniversary-add`, `anniversary-update`, `anniversary-delete` |
| Tag Aggregation | `tags`, `tag-rename` (atomic rename/merge), `tag-delete` (`--replace-with`) |
| Idea Notes | `notes`, `note-add`, `note-update` (tags, favorites, text), `note-delete`, `note-to-task` |
| Daily Reflection | `summary` (`--feeling`, `--energy`, legacy `--mood`; confirm in chat before writing) |

Run `node scripts/open-one.mjs --help` for full options and examples.

## Optional: Streamable HTTP MCP

If your agent host natively supports Streamable HTTP MCP, you can also attach:

- Endpoint: `POST http://<YOUR_SERVER_HOST>:3001/mcp` (JSON-RPC 2.0, **21 tools**: 10 read-only including `search_all` and `list_notes`, 11 write including `manage_note`, `manage_habit`, `checkin_habit`, `manage_tag` & `manage_anniversary`)
- Keep `skills/open-one-focus/SKILL.md` enabled alongside MCP for workflow guardrails (three task outcomes — completed / reversible abandoned with MIT auto-vacate / physical delete, separated multi-reminders & non-overwriting snooze, three distinct streak definitions, Webhook vs Bot morning digest dedupe, solar/lunar correction vs conversion, idempotency keys, read-after-write verification, confirmation before destructive operations, and confirmed evening shutdown).

## License

[MIT](LICENSE)
