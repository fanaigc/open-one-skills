---
name: open-one-focus
description: Operate the 晨汐日课 (open-one) personal focus board and daily habit tracker via its zero-dependency Node 22+ REST CLI or Streamable HTTP MCP endpoint. Use when reading today/week/month context, managing daily habits and check-ins, capturing and searching idea notes or turning them into inbox tasks, quick-adding tasks with idempotency keys, importing library items, managing subtasks, updating or rescheduling tasks, planning a day, or finding and reading historical daily reflections, guiding a confirmed evening shutdown and reflection.
license: MIT
compatibility: Node.js >= 22 (zero external npm dependencies)
---

# 晨汐日课（open-one）AI 专注看板操作规范

通过统一 HTTP 通道操作「晨汐日课（open-one）」状态底座。本技能零第三方依赖，支持脱离主仓库独立安装与运行（如 `npx skills add fanaigc/open-one-skills --skill open-one-focus -g`）。

## 必须遵守的操作铁律

1. **禁止旁路直写 SQLite**：永远通过 `scripts/open-one.mjs`（REST API）或 `POST /mcp` 调用后端，严禁直接读写任何 `.sqlite` 数据库文件。
2. **先读上下文，写后必回读核对**：
   - 任何规划、改期或复盘前先读取目标日上下文（`today`）。
   - `add` 返回体不含所属日期与 MIT 标记，写入后须回读目标日或任务库核对落位。
3. **每个逻辑动作使用唯一幂等键**：
   - 调用 `add`、`plan`、`checkin` 或 `anniversary-add` 时**始终传入唯一且稳定的 `--idempotency-key` / `clientRequestId`**；
   - 超时重试必须复用**相同的键、相同的目标日期和相同的载荷**；新意图必须换新键；
   - `update`、`import-library`、`add-subtask`、`update-subtask`、`delete-subtask`、`habit-add`、`habit-update`、`anniversary-update`、`summary`、`tag-rename`、`tag-delete` 无全局幂等键保护，超时不确定是否落库时**先回读再决定是否补做**，严禁盲目重试。
4. **高危删除、全局改标签、替换与越额补签必须先确认**：
   - `delete` 会物理删除任务并级联删除子任务，`delete-subtask` 会物理删除单条子任务，`anniversary-delete` 会物理删除纪念日，`tag-delete`（及 MCP `manage_tag({ action: "delete" })`）会批量清空或替换所有关联任务与习惯的标签（以上均仅 `full` 凭据可用；日常停用习惯或纪念日优先使用 `--archive`）；
   - **调用 `tag-delete` 或全局 `tag-rename`（或 MCP `manage_tag` 的 `delete` / `rename`）前，必须先用 `tags` / `manage_tag({ action: "list" })` 查出影响的任务与习惯条数并向用户确认，再执行写操作**（目标标签已存在时 `rename` 会不可逆合并）；
   - `plan --replace`（或 JSON 内 `replaceExisting: true`）会**物理删除目标日全部未完成任务（含未完成 MIT）及子任务**；
   - `checkin --force`（跳过习惯每自然月补签上限，专用于一次性迁入历史记录）与调高 `monthlyBackfillLimit` 均仅 `full` 凭据可用；**日常补签超额时直接停止并告知用户，严禁自行调大 `monthlyBackfillLimit` 来绕过补签限制**；历史迁入经用户明确确认后，由 `full` 凭据逐日传 `--force`（每个日期使用独立幂等键），不改动长期额度；
   - 默认只追加（不传 `--replace`）。凡涉及删除、全局改标签、替换或越额补签，必须先向用户说明清单并取得明确同意。
5. **保护用户原有复盘手记（确认式晚间收口）**：
   - 严禁自动帮用户勾选完成任务、擅自改期或清空 MIT；不得根据文本、任务完成情况或旧状态推断心情与精力；
   - **未获用户确认前，严禁调用 `summary`（包括 `--draft`）**——`summary --draft` 不是只读预览，仍会发送 `PUT` 写入数据库并把 `saved` 置为 `false`！未确认前请**只在对话中拟稿并展示差异**；
   - 经用户明确确认后再写入，写入前先回读目标日已有的 `highlight` 与 `note`，只提交确认变更的字段并写后回读核对。若只改高光或正文而另一字段为空，服务端会自动补齐；需保持为空时显式传该空字段。
6. **区分多步工具的部分失败**：
   - 通过 MCP 调用 `upsert_mit` 或 `update_task` 同时组合多个动作时，各步骤分独立事务执行，后一步失败**不会回滚前一步**；收到 `result.isError: true` 时先回读状态再止损。

## 领域语义与枚举速查

- **MIT（今日要事）**：每日最多 1 条，必须有明确日期（无日期任务不能设为 MIT）。`clear-mit` 会将 MIT **降级**为普通待办，不删除任务与子任务。
- **任务三种终态区分（完成 / 放弃 / 删除）**：
  - **完成**（`--done` / `status: "completed"`）：正常履约计入完成率、专注时长与连续天数。
  - **放弃**（`--abandon` / `status: "abandoned"`）：原计划主动取消或不做了，**可逆且 `write`+ 凭据即可调用**。放弃后保留任务与历史供复盘（出现在 `grouped.abandoned` 与 `progress.abandonedTasks`），同时自动踢出逾期列表、取消所有待发提醒、**不计入完成率分母**；**放弃今日 MIT 会自动移出要事位**（`isMit` 置为 `false`）腾空等待重新设定要事。随时可用 `--reopen` / `status: "pending"` 恢复为待办（将已放弃任务 `promote-mit` 也会自动恢复为待办）。
  - **物理删除**（`delete`）：仅用于录入误操作/重复项，不可逆且仅 `full` 凭据可用；当用户说“不做了 / 算了 / 取消了”时，优先用 **`update <taskId> --abandon`**（或 MCP `update_task({ status: "abandoned" })`）而非物理删除。
- **日期参数区分**：`add` 不传 `--date` 时按文本解析日期或默认今日；`--date ""` 存入任务库（默认 `inbox`）；`update --date null` 退回任务库（可配合 `--kind inbox|template`）。
- **任务库（`inbox` vs `template`）**：使用 `import-library <itemId>` 导入某日——`inbox` 为**原子移动**（原条目从收集箱消失，子任务跟随），`template` 为**克隆**（保留原模板）；不要把“按标题复制新建”误报为“已从收集箱移入今日”。
- **三套连续天数口径（严禁混用）**：
  - `streak.currentStreak`：**普通任务或 MIT 任一完成**的排期日期连续数（按任务排期 `date` 算，不含习惯、复盘与无日期库项）。
  - `mitStreak.currentStreak`：**仅已完成 MIT** 的连续天数（自动派生，无需手动建习惯）。
  - `habits[].currentStreak`：**各自定义习惯各自独立**的连续天数（来自 `habit_checkins`）。
- **检索能力分工（避免漏查或误以为不能搜）**：
  - **跨域关键词搜索**（推荐用于回忆历史备注/总结/打卡/任务/纪念日线索）：CLI `search "<关键词>"` 或 MCP `search_all({ q })`，一次查任务标题/标签/`note`/子任务、已保存每日复盘、活跃习惯打卡备注与纪念日标题/备注（按日期降序返回短摘录，支持 `--limit`/`--offset` 分页，`--include-drafts` / `--include-archived` 纳入草稿与归档项）。
  - **灵感随记检索**：用 CLI `notes --query "<关键词>"` 或 MCP `list_notes({ q })` 查询，随记不纳入 `search_all`。
  - **任务库与排期任务检索**：CLI `library --query "<关键词>" --include-scheduled` 或 MCP `list_library({ query, includeScheduled: true })`，仅匹配标题/标签/子任务，已排期部分最多返回 50 条（`scheduledHasMore: true` 表示有更多）。
- **标签管理与无标签语义**：任务与习惯均允许空字符串 `""` 表示无标签（如 `update <id> --tag ""`、`habit-update <id> --tag ""`）；周报分布将无标签任务归入 `未分类`。使用 `tags` 查看全局非空标签及关联任务/习惯计数，确认影响范围后再执行 `tag-rename`（兼合并）或 `tag-delete`（默认清空标签，可加 `--replace-with` 替换为兜底标签）。
- **每日打卡（Habits）**：习惯独立建表（不混入任务表）；`today` / `week` / `calendar` 均会一并返回 `mitStreak` 与 `habits`（含 `reminderTime`、`reminderSlots` 与 `todayChecked`）；按名称打卡若命中多个活跃习惯会返回 `409 CONFLICT` 并列出候选 ID，请向用户确认后改传 `habitId`。禁止对未来日期打卡。
- **纪念日（Anniversaries）与 0-Token 提醒引擎协作铁律**：
  - **严禁大模型心算农历或倒数天数**：一切公农历换算、`nextDate`、`daysUntil`、`elapsedDays` 与周年/岁数必须以 `today`（`upcomingAnniversaries`）、`anniversary-preview` 或 `anniversaries` / MCP `manage_anniversary` 返回值为准。
  - **早报尊重 Webhook 分工，绝不双重催办**：读取 `today` 返回的 `reminderChannel` 与 `upcomingAnniversaries[].willWebhookRemindToday`——当 `reminderChannel.active === true` 且对应项已由 Webhook 接管（`willWebhookRemindToday === true`）时，早报不要重复逐条报时或催办；仅当未被 Webhook 接管且 `reminderHitToday === true` 时在早报主动播报并结合 `note` 线索给建议；若 `reminderChannel.terminalFailedCount > 0`，在摘要末尾加一行通道投递异常提示即可。
  - **严格区分「历法纠错」与「公农历同日换算」**：用户说“填成了公历，其实是农历 X 月 X 日”时保留月日数字只改 `calendarType: "lunar"`；用户说“只知道身份证公历生日，想按农历过”时，先用 `anniversary-preview` 查 `originLunar` 再保存，绝不凭印象盲转。
  - **不胡编年份 & 保护旧线索**：用户未提年份时 `year` 留空（不传 `--year`）；事后补充礼物记录时先读原 `note` 再追加，不覆盖旧内容。
  - **单任务多提醒与延后不覆盖闭环**：任务自带的自动提醒（日程前 10m / 截止前 60m）与额外提醒节点（`task_reminders`）并行共存、互不遮挡。当用户回复“过 20 分钟再提醒我一下”时，直接用 `remind-add <taskId> "YYYY-MM-DD HH:mm" --snooze` 或 `update <taskId> --snooze-until "YYYY-MM-DD HH:mm"`（MCP `update_task({ addReminder: { remindAt, kind: "snooze" } })` 或 `snoozedUntil`）追加一条延后节点，不会吞掉原定截止提醒；支持单任务挂多条提醒（最多 10 条待发）、随时 `remind-remove` 取消单条，并可用 `upcoming` 查看未来预计发送的提醒计划。
- **常用枚举**：
  - `--time-type`：`scheduled`（指定时段）| `deadline`（截止时间）| `flexible`（随时可做）
  - `--period`（习惯期望时段）：`morning` | `afternoon` | `evening` | `any`
  - `plan` JSON 结构：`{ "mit": { "title": "...", "tag": "#深度成长", "duration": "60m", "timeType": "scheduled", "timeLabel": "09:30 - 11:00", "subtasks": ["..."] }, "tasks": [ ... ] }`（`mit` 省略则保留原 MIT，`mit: null` 则降级原 MIT）。
- **自省真相源**：完整命令帮助见 `node scripts/open-one.mjs --help`；REST OpenAPI 见 `GET /api/openapi.json`；MCP 工具见 `POST /mcp` 的 `tools/list`。

## 配置与连通诊断（兼容 `zsh` / `bash` 与独立安装）

在**本技能目录**下执行 `node scripts/open-one.mjs <subcommand>`（避免在 `zsh` 下把含空格命令塞进标量变量再直接 `$VAR` 调用）。

支持两种配置方式（环境变量优先于配置文件）：

1. **环境变量**（推荐用于 Bot / CI / 容器）：
   - `OPEN_ONE_API_URL`：后端地址（如 `http://127.0.0.1:3001` 或局域网服务地址）
   - `OPEN_ONE_API_TOKEN`：可选 Bearer Token（日常个人管家推荐只授予受限写令牌 `OPEN_ONE_SAFE_WRITE_TOKEN`）
   - `OPEN_ONE_TIMEOUT_MS`：可选请求超时毫秒数（默认 `15000`）
   - `OPEN_ONE_NO_DOTENV=1`：显式禁用一切本地 `.env` 文件回退
2. **本机独立配置文件**（适用于多终端免重复导环境变量）：
   - 在 `~/.config/open-one/env`（或 `OPEN_ONE_ENV_FILE` 指定路径）写入 `OPEN_ONE_API_URL=...` 与可选 `OPEN_ONE_API_TOKEN=...`。
   - **凭据隔离原则**：一旦进程环境显式设置了 `OPEN_ONE_API_URL` 或 `OPEN_ONE_API_TOKEN`，脚本绝不会再从任何本地文件回退继承 `OPEN_ONE_API_TOKEN`。

```bash
# 0. 一键诊断联通、鉴权与当前服务端日期（绝不回显令牌明文）
node scripts/open-one.mjs doctor

# 1. 读取今日、指定日、本周、月度热力图、任务库与跨域全文检索
node scripts/open-one.mjs today
node scripts/open-one.mjs today --date "$TARGET_DATE"
node scripts/open-one.mjs week
node scripts/open-one.mjs calendar --month "2026-12"
node scripts/open-one.mjs library --kind inbox --query "$KEYWORD"
node scripts/open-one.mjs library --query "$KEYWORD" --include-scheduled
node scripts/open-one.mjs search "$KEYWORD" --limit 20

# 2. 自然语言快记（务必传唯一幂等键；支持 --duration-minutes、--subtask、--note）
REQ_KEY="add-$(date +%Y%m%d%H%M%S)-01"
node scripts/open-one.mjs add "明天 14:00-15:00 产品评审 #深度成长" --duration-minutes 60 --subtask "整理议程" --note "对齐核心里程碑" --idempotency-key "$REQ_KEY"

# 无日期存入收集箱（同样带唯一幂等键）
INBOX_KEY="inbox-$(date +%Y%m%d%H%M%S)-01"
node scripts/open-one.mjs add "整理年度相册 #生活琐事" --date "" --kind inbox --idempotency-key "$INBOX_KEY"

# 3. 更新任务（完成/放弃/恢复）、改期、任务库导入、管理子任务、晋升/降级 MIT
node scripts/open-one.mjs update "$TASK_ID" --done
node scripts/open-one.mjs update "$TASK_ID" --abandon
node scripts/open-one.mjs update "$TASK_ID" --reopen
node scripts/open-one.mjs update "$TASK_ID" --date "$NEXT_DATE" --time-type flexible --time-label ""
node scripts/open-one.mjs import-library "$LIB_ITEM_ID" --date "$TARGET_DATE"
node scripts/open-one.mjs add-subtask "$TASK_ID" "确认评审议程"
node scripts/open-one.mjs update-subtask "$SUBTASK_ID" --done
node scripts/open-one.mjs delete-subtask "$SUBTASK_ID"
node scripts/open-one.mjs promote-mit "$TASK_ID" --date "$TARGET_DATE"
node scripts/open-one.mjs clear-mit --date "$TARGET_DATE"

# 4. 单事务批量规划（默认追加；使用 --file 传入 JSON 文件避免壳转义问题）
PLAN_KEY="plan-${TARGET_DATE}-01"
node scripts/open-one.mjs plan --date "$TARGET_DATE" --file "$PLAN_JSON_PATH" --idempotency-key "$PLAN_KEY"

# 5. 一句话复盘：仅在回读确认高光为空、用户确认正文后，显式保持高光为空
node scripts/open-one.mjs summary --date "$TARGET_DATE" --note "$CONFIRMED_NOTE" --highlight ""
# 若已有高光，请省略 --highlight，不要传空串。

# 6. 每日打卡（新建习惯、按名/ID 打卡、常规补签、管理员确认后历史迁入、撤销）
node scripts/open-one.mjs habits
node scripts/open-one.mjs habit-add "健身操" --tag "#健康习惯" --reminder "12:00" --backfill-limit 1
node scripts/open-one.mjs checkin "健身操" --idempotency-key "chk-20261226-01"
# 常规补签（过去日期自动计为补签并校验当月额度，不改 monthlyBackfillLimit）
node scripts/open-one.mjs checkin "健身操" --date "2026-12-25" --note "补录昨日" --idempotency-key "chk-20261225-01"
# 一次性历史迁入（仅 full 凭据且须先获用户确认，逐日传 --force 与独立幂等键）
node scripts/open-one.mjs checkin "健身操" --date "2026-12-22" --force --note "历史迁入" --idempotency-key "mig-gym-20261222"
node scripts/open-one.mjs checkin "健身操" --undo

# 7. 纪念日（支持公/农历、不填年份、单整数分级防轰炸提醒与双历实时预览）
node scripts/open-one.mjs anniversaries --within-days 30
node scripts/open-one.mjs anniversary-preview --calendar lunar --year 1994 --month 11 --day 23 --category birthday
node scripts/open-one.mjs anniversary-add "妈妈生日" --category birthday --calendar lunar --month 8 --day 15 --remind-days 7 --note "喜欢鲜花，忌海鲜" --idempotency-key "ann-mom-bday"
node scripts/open-one.mjs anniversary-update "$ANN_ID" --note "喜欢鲜花，忌海鲜；2026年送了护颈仪"
node scripts/open-one.mjs anniversary-update "$ANN_ID" --archive

# 8. 标签汇总、重命名/合并与删除（写操作前务必先执行 tags 确认影响条数）
node scripts/open-one.mjs tags
node scripts/open-one.mjs tag-rename "#旧标签" "#新标签"
node scripts/open-one.mjs tag-delete "#旧标签"
node scripts/open-one.mjs tag-delete "#旧标签" --replace-with "#兜底标签"

# 9. 未来提醒计划预览、单任务多提醒 / 延后（不覆盖原提醒）与习惯多槽位提醒
node scripts/open-one.mjs upcoming --hours 24 --limit 10
node scripts/open-one.mjs remind-add "$TASK_ID" "2026-12-26 20:40" --snooze --label "再确认一下"
node scripts/open-one.mjs remind-remove "$TASK_ID" "$REMINDER_ID"
node scripts/open-one.mjs update "$TASK_ID" --snooze-until "2026-12-26 15:30"
node scripts/open-one.mjs update "$TASK_ID" --mute-reminder
node scripts/open-one.mjs habit-update "$HABIT_ID" --reminder-slots "09:00,11:00,12:00"

# 10. 核对审计日志
node scripts/open-one.mjs activity --limit 10
```

## 轻量复盘（v0.11.1）

- 一句话也可以完成复盘。用户只想记感受时，不追问高光、明日计划或未完成任务。心情、精力、正文可单独记录；只有明确要求晚间收口时才进入任务处理流程。
- 保留用户原话为 `note`。先读目标日：补充时将新内容另起一段追加，替换须明确确认。已有独立高光不改；若高光为空，写正文时显式传 `highlight: ""`，避免旧接口自动复制正文。只记录心情或精力时不传文本字段。
- 仅在用户要求时提炼高光或明日微调，先在对话中展示并确认，再分别写入 `highlight` / `tomorrowTip`。不得用提炼内容替代原文，不自动创建任务。写入前回读核对，写后验证。

## 复盘心情与精力

- **心情**：CLI 自 v0.11.0 起用 `summary --feeling`，MCP `save_daily_summary` 用 `feeling`。五档：很不好 `very_bad`、不太好 `bad`、一般 `neutral`、不错 `good`、很好 `very_good`。
- **精力**：CLI 用 `summary --energy`，MCP 用 `energy`。三档：疲惫 `low`、适中 `medium`、充沛 `high`。
- CLI 接受中文或编码，MCP 传编码。两项分别省略保留、传 `""` 清除。CLI `--mood` 也接受新五档（写 `feeling`）；原四类（心流专注、平稳推进、略感疲惫、需要休息）及空串继续写旧 `mood`，清除新心情用 `--feeling ""`。旧状态与新心情/精力分别记录，不自动换算。
- 只保存用户明确给出且确认的字段，写后回读对应日期核对。CLI 在写入前检查服务器是否支持新字段；MCP 必须先在 `tools/list` 确认 `save_daily_summary` 参数包含要写的字段，旧服务可能忽略新字段，不能将工具成功当作已记录。

## 历史复盘检索与引用

- 只找复盘：CLI `search "<关键词>" --types summary`，MCP `search_all({ q, types: ["summary"] })`。检索高光、正文和明日微调，不按心情或精力做全文搜索。默认只查已保存记录；用户要求查草稿时加 `--include-drafts` / `includeDrafts: true`。网页本地未保存的编辑对 Agent 不可见。
- 按 `hasMore` 和 `nextOffset` 翻页。摘录不是全文，按命中日期调用 `today --date YYYY-MM-DD` 或 `get_today_context({ date })` 读取完整 `summary`；已知日期直接读取。按年月倒序组织，状态单列，相同高光和正文不重复。看统计用 week/calendar，不把手记当作统计指标。
- 引用随记：先用 notes/list_notes 确认原文和目标日期，回读目标日，将原文追加到已有正文（`note`）末尾并展示差异。经确认才写，保持原随记不变，不创建任务。不要把 CLI 草稿写入当作网页本地预览。

## 灵感随记

随记保存还不需要执行的想法，不视为任务或每日复盘。先按关键词、标签或收藏状态检索，明确目标后修改对应 `id`；只在用户要求转为待办时创建收集箱任务，保留原随记。创建及转任务使用各自稳定的幂等键，网络超时按同键同载荷重试；编辑、收藏或删除超时先回读核对。删除只允许 `full` 凭据，操作前先取得用户明确同意。

| 用途 | CLI 命令与参数 | MCP 工具与参数 |
| --- | --- | --- |
| 查询随记 | `notes [--query <词>] [--tag <标签>] [--favorite[=false]]` | `list_notes`：可选 `q`、`tag`、`favorite` |
| 写下随记 | `note-add <正文> [--tags <标签>…] [--favorite] --idempotency-key <键>` | `manage_note`：`action: "create"`、`body`、`clientRequestId`，可选 `tags` 和 `favorite` |
| 编辑或收藏 | `note-update <id> [--body <正文>] [--tags <标签>…] [--clear-tags] [--favorite[=false]]` | `manage_note`：`action: "update"`、`id`，提供要改的 `body`、`tags` 或 `favorite` |
| 转任务 | `note-to-task <id> --idempotency-key <键>` | `manage_note`：`action: "to_task"`、`id`、`clientRequestId` |
| 删除 | `note-delete <id>` | `manage_note`：`action: "delete"`、`id` |

每个标签用一次 `--tags`；编辑时 `--clear-tags`（MCP 用 `tags: []`）清空。`--favorite=false` 用来查未收藏或取消收藏。

## 标准工作流

1. **早间规划**：`today` 查看逾期与既有安排 → `library --kind inbox` 检索待办 → 在对话中提出建议 MIT 与 3–5 项待办 → 经用户确认后用 `plan`（不加 `--replace`，带唯一幂等键）或 `import-library` 落库 → 回读 `today` 核对。
2. **随时快记**：口语化任务直接用 `add` + 唯一幂等键交给后端解析日期与时刻；明确是待办但不排期时传 `--date "" --kind inbox` → 回读核对。
3. **确认式晚间收口（Daily Shutdown）**：
   - 运行 `today` 读取当日完成项、未完成项及现有 `summary.highlight` / `summary.note`；
   - 在对话中列出未完成项请用户逐项拍板（顺延明天 / 放弃不再做 / 退回收集箱 / 保留不动），并给出总结草稿与差异对比；
   - 仅按用户明确指令执行更新，保存复盘时只传确认变更的字段，避免旧值覆盖其他端的新内容；
   - 若发现期间数据已变化，先停止写入并向用户汇报最新状态，完成后回读确认。
4. **周报与月度复盘**：运行 `week` 获取 7 天完成率、MIT 达成天数、标签专注时长与每日手记（或运行 `calendar` 看整月节律），输出结构化复盘。
