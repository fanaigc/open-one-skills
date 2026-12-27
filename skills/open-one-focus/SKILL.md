---
name: open-one-focus
description: Operate the 晨汐日课 (open-one) personal focus board and daily habit tracker via its zero-dependency Node 22+ REST CLI or Streamable HTTP MCP endpoint. Use when reading today/week/month context, managing daily habits and check-ins, capturing and searching idea notes or turning them into inbox tasks, scheduling Chinese reminders, completing ordinary tasks or MITs, quick-adding tasks with idempotency keys, importing library items, managing subtasks, updating or rescheduling tasks, planning a day, or finding and reading historical daily reflections, guiding a confirmed evening shutdown and reflection.
license: MIT
compatibility: Node.js >= 22 (zero external npm dependencies)
---

# 晨汐日课

仅通过服务端操作。CLI 在技能根目录执行 `node scripts/open-one.mjs <命令>`，下文省略前缀。也可单独使用 MCP，不要两条通道重复写。

## 首次接入

- Node ≥22，无依赖。向服务管理员取得服务根地址和受限写凭据，分别配置 OPEN_ONE_API_URL、OPEN_ONE_API_TOKEN，或放入仅本人可读的 ~/.config/open-one/env；不要在对话或日志粘贴令牌。远程使用 HTTPS。显式指定地址时同时指定令牌，不跨来源继承。
- `version` → `doctor`（检查 ok、authOk、todayKey；可读不代表可写）→ `help`。MCP 使用同一凭据连接 POST /mcp，initialize → notifications/initialized → tools/list，按返回 schema 调用。缺字段先升级，不得用忽略新参数的旧服务试写。
- 读取 `today` / get_today_context，核对服务日期、目标日期及 reminderChannel；只查任务可用 `today --compact` / compact:true。跨天、长对话、指代不清时重新读，不依赖旧 ID 或私有记忆。

## 常用意图

|用户说|CLI（变量由本次确认结果填入）|MCP|
|---|---|---|
|提醒我下午三点半拿酱油|一行执行下例|quick_add_task：text 为拿酱油，targetDate 为目标日，timeType scheduled，timeLabel 15:30，reminderLeadMinutes 0，clientRequestId 为本次键|
|三点半做 / 三点半前交|先确认上午或下午。做用 scheduled，截止用 deadline；沿用默认提前量则省略 --reminder-lead|同上，省略提前量|
|提前20分钟 / 只要额外提醒|--reminder-lead 20 / -1；只提醒不排时段用净标题加 --reminder-lead -1 --remind-at "$DAY 15:30"，不要再写日程|reminderLeadMinutes 或独立 remindAt|
|改期 / 追加延后|update "$ID" --date "$DAY" / remind-add "$ID" "$DAY 16:00" --snooze|update_task 的 date / addReminder:{kind:"snooze",remindAt:目标时刻}|
|已完成 / 不做了|update "$ID" --done --expected-rev "$REV" / update "$ID" --abandon|update_task：taskId、expectedRev、status completed 或 abandoned|
|查未来提醒、审计、年标注、双历|upcoming / activity / markers --year "$YEAR" / anniversary-preview|preview_reminders / list_activity / get_calendar_markers / preview_anniversary|

```bash
node scripts/open-one.mjs add "拿酱油" --date "$DAY" --time-type scheduled --time-label 15:30 --reminder-lead 0 --idempotency-key "$KEY"
```

- 普通任务默认不设重点。仅明确指定今日要事才用 --mit / asMit；已有重点先确认替换。时间已过或有冲突先问，不擅自顺延。准点不要叠加 remindAt；已有同刻自定义节点先核对并保留用户其他提醒。静音 --mute-reminder 关闭全部，--reminder-lead null 恢复全局提前量，不修改全局。
- 完成先在指定日 mit 和 tasks 按标题、日期、状态匹配，未命中用 search / search_all；同名、跨日或对象变化先澄清，已完成不再写。按返回 id、isMit、changed、status、mitStreakDays、remainingCount 反馈；普通完成不庆祝重点。回读后可建议未完成重点或最近日程，不代做或自动晋升。
- 写后按 ID 回读目标日或 library，核对 date、timeType、timeLabel、提醒策略和独立节点；近期再查 upcoming（最多72小时）。通道关闭、静默、超出窗口或未核实必须说明，不保证送达。
- 每个创建、计划、打卡、转换动作使用独立稳定键；超时仅同键、同载荷、同日期重试。无键写或 MCP isError 先回读及查审计，组合调用可能部分落库，仅补缺失步骤。401/403 停止，409 重读，参数错误先修正，无回执报未核实。
- 习惯、随记、复盘、纪念日、标签、任务库、周月报、批量规划和子任务按需阅读 [操作手册](references/operations.md)。删除、替换、全局改标签和越额补签必须先展示影响并确认；复盘含草稿也须确认，禁止绕过权限。
