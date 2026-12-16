# TASK-403 作答异常路径验证记录

> 生成日期：2026-12-16 ｜ 状态：`REVIEW`（自动化证据已具备；真实运行人工操作待执行）

## 1. 自动化验证（已通过）

来源：`cargo test`（91 passed）。

| 验收项 | 对应测试 | 结果 |
| --- | --- | --- |
| 草稿增量合并并持久化，重启后恢复一致（AC-021 数据面） | `domain::exam::tests::draft_merge_persists_and_survives_restart` | 通过 |
| 恢复时已超限：立即自动交卷，不询问（BR-027） | `domain::exam::tests::expired_draft_auto_submits_on_resume` | 通过 |
| 交卷后草稿写入被拒绝（EXAM_SUBMITTED） | `domain::exam::tests::submit_locks_answers` | 通过 |
| 听力按音频段独立计数、达上限拒绝（BR-012） | `domain::exam::tests::listen_plays_count_per_audio_and_reject_over_limit` | 通过 |
| 草稿不能把听力次数写到超过上限 | `domain::exam::tests::draft_save_cannot_exceed_listen_limit` | 通过 |
| 引用文件缺失时在会话中标注（BR-024） | `domain::exam::tests::start_creates_timed_session`、`domain::library::tests::detail_strips_answers_and_criteria` | 通过 |
| 试卷删除级联清理、其他试卷不受影响（BR-026） | `domain::library::tests::delete_cascades_all_related_records_only_for_target_paper` | 通过 |
| 作答中草稿标记（FLOW-005 入口） | `domain::library::tests::list_marks_draft_flag` | 通过 |

数据库层：`storage::tests::open_creates_schema_in_wal_mode` 验证 WAL 模式，强杀后重启由 SQLite WAL 恢复保证。

## 2. 真实运行验证清单（待人工执行）

前置：开发库 `%APPDATA%\ai-exam-generation-dev\data.db` 中需有一份样例试卷（AI-303 出卷页完成后可生成；当前可用测试夹具插入）。

| # | 场景 | 操作 | 预期 | 结果 |
| --- | --- | --- | --- | --- |
| 1 | 强杀恢复 | 开始作答 → 填写部分题目、播放听力 1 次 → 强制结束进程 → 重新打开应用 → 进入该试卷继续作答 | 草稿答案、听力已用次数恢复；剩余时间按实际经过时间继续（AC-021） | 待执行 |
| 2 | 超时自动交卷 | 作答中关闭程序，待超过限时后重新打开进入该试卷 | 不询问、立即自动交卷并显示算分选择（BR-027） | 待执行 |
| 3 | 断网作答 | 断开网络 → 进入作答页 | 可作答、听力与草稿保存正常；AI 对话按钮置灰并说明；交卷后提示仅能转待判分（BR-011） | 待执行（"转待判分"由 AI-501 的 `grading_start(immediate=false)` 落地，可复验） |
| 4 | 资源缺失 | 将试卷引用的图片/音频文件移动或改名 → 进入作答页 | 该题提示资源缺失，其他题正常（BR-024、ST-405） | 待执行 |
| 5 | 草稿保存失败 | 模拟数据库不可写（如占用/只读）后修改答案 | 顶部出现「草稿未保存」提示（TASK-402 验收第 2 条） | 待执行 |

## 3. 待补齐事项

- 场景 3 的「交卷转待判分」已由 AI-501（`grading_start(immediate=false)` → `pending`）实现，待人工复验。
- 真实运行截图/录屏在人工执行时补充到本目录。
