# Logic Optimization Plan (使用逻辑优化路线图)

> Active roadmap for workflow & logic improvements in Scholar's Dungeon. Execute one item at a time with full verification and clear user test steps.

## Status Overview

| # | Item | Status | Target Version |
|---|------|--------|----------------|
| 1 | End of the Day 晚间复盘打通 Ledger 漏记闭环 | Done | `v1.9.11` |
| 2 | Record / Stats 一键直达对应日期的 Ledger | Done | `v1.9.12` |
| 3 | Tag Registry 新增“按最新关键词批量补匹配未分类条目” | Done | `v1.9.12` |
| 4 | 统一“补录专注（Backfill）”与“Ledger 新建 Focus”的心智 | Done | `v1.9.12` |
| 5 | List 连续补录键盘流 | Done | `v1.9.12` |
| 6 | Explore Session Notes 简易 Markdown 输入与实时渲染 | Done | `v1.9.12` |

---

## 1. End of the Day 晚间复盘打通 Ledger 漏记闭环

- **Problem**: Ledger List 已经能识别当天的 Unlogged Gaps（漏记时段）和 Overlaps（重叠），但在晚间进入 End of the Day 复盘时看不到这些提醒，无法直接在睡前把当天的时间账补齐。
- **Solution**:
  - 在 End of the Day 页面整合当天 Ledger 审计卡片：展示今日 **Unlogged Gaps（漏记段数 & 总时长）**、**Overlaps（重叠段数 & 总时长）**、**未分类条目** 以及今日闭环健康度。
  - 列出具体漏记时段（如 `14:00–14:45 · 45m`）与重叠时段，提供 **一键跳转到对应日期的 Ledger List / Calendar 补漏**（自动切到对应视图并聚焦/滚到问题所在行）。
  - 保留并强化快速归类未分类条目与 **一键入睡（Sleep Now）**（同时兼容活跃计时器提示与双向睡眠同步），形成「早起 → 计时/记账 → 晚间补漏与入睡」完整闭环。

---

## 2. Record / Stats 一键直达对应日期的 Ledger

- **Problem**: 排查某一天的数据异常（比如某天专注时长或睡眠柱状图不对劲）时，需要手动切到 Ledger 再翻日期核对。
- **Solution**:
  - 给 Record / Stats 的每日专注与睡眠柱状图、详情弹窗（DailySessionsModal）及 Tooltip 增加 **Open in Ledger** 快捷入口。
  - 点击后直接跳转到那一天的 Ledger Calendar 或 List 视图核对和修改。

---

## 3. Tag Registry 新增“按最新关键词批量补匹配未分类条目”

- **Problem**: 一级分类和二级标签都已支持自定义关键词，但新增或修改关键词后只对之后新建的条目生效，历史未分类记录仍需手动逐条修改。
- **Solution**:
  - 在 Tag Registry 中新增轻量入口（如 `Re-match Unclassified`），支持按最新关键词一键批量归类历史（或近 7 / 30 天）未分类记录。
  - 提供匹配结果预览（命中条数与归类映射）以及一键撤销（Undo）。

---

## 4. 统一“补录专注（Backfill）”与“Ledger 新建 Focus”的心智

- **Problem**: 在 Ledger 中新建 Focus 并绑定 Expedition 已可自动同步 Session 和金币/XP，但界面上仍并存 `BulkSessionModal`（批量补录专注），容易让用户困惑该从哪里录入。
- **Solution**:
  - 明确二者分工：单条补录与精细时间轴调整走 Ledger，多日批量导入/补录走 Backfill。
  - 在 Backfill 弹窗与相关入口提供清晰指引，说明二者数据完全互通，并支持一键跳转。

---

## 5. List 连续补录键盘流

- **Problem**: 补记过去几个小时的多件事时，每在末尾结束时间行填完一条就需要重新用鼠标点击下一条输入框。
- **Solution**:
  - 在 Ledger List 末尾结束时间锚点行按 `Enter` 创建条目后，自动将焦点落到新生成的下一条锚点事件输入框里。
  - 连续补记 5–6 条记录可全程键盘流操作，无需频繁切换鼠标。
