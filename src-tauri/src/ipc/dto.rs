//! IPC 契约数据结构（ARCHITECTURE 7.4）。
//!
//! 约定（DEC-017）：字段统一 snake_case，前端 `src/types/ipc.ts` 手工一一对应；
//! 本文件只放跨命令共享的结构，命令专属参数在各领域命令模块内定义。

use serde::{Deserialize, Serialize};

// 设置领域的数据结构直接作为契约类型（字段与 ARCHITECTURE 7.4 一致）
pub use crate::domain::settings::app_setting::AppSettings;
pub use crate::domain::settings::model_config::{ModelConfig, ModelConfigInput, Purpose};

/// 通用成功响应（`{ ok }`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OkResponse {
    pub ok: bool,
}

impl OkResponse {
    pub fn ok() -> Self {
        Self { ok: true }
    }
}

/// 设置页快照：模型配置列表 + 全局设置。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SettingsSnapshot {
    pub model_configs: Vec<ModelConfig>,
    pub settings: AppSettings,
}

/// 长任务类型，用于 `TaskHandle` 与事件订阅分流。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    Generation,
    Grading,
    Chat,
}

/// 长任务提交后的句柄（DEC-018）：命令立即返回，进度与结果经事件推送。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskHandle {
    pub task_id: String,
    pub kind: TaskKind,
}

/// 试卷库列表项（API-005）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaperSummary {
    pub id: String,
    pub name: String,
    /// 学习阶段
    pub stage: String,
    pub subject: String,
    pub difficulty: String,
    pub total_score: f64,
    pub duration_minutes: i64,
    /// 是否存在未完成作答（FLOW-005 的「作答中」标签）
    pub has_draft: bool,
    /// ISO 8601 时间字符串
    pub updated_at: String,
}

/// 答卷状态（ENT-02 状态机）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExamStatus {
    /// 作答中（草稿态）
    Answering,
    Submitted,
    Grading,
    /// 待判分
    Pending,
    Graded,
}

/// 作答会话（API-008/009/010）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamSession {
    pub exam_id: String,
    pub paper_id: String,
    pub status: ExamStatus,
    /// ISO 8601 截止时刻
    pub deadline_at: String,
    /// 答案快照（题目 id → 作答内容），由前端按题目结构解释
    pub answers: serde_json::Value,
    /// 听力已用次数（音频题 id → 已用次数，BR-012）
    pub listen_usage: serde_json::Value,
    pub remaining_seconds: i64,
}

/// 单题改分记录（ENT-03，BR-010/020）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreAdjustment {
    pub old_score: f64,
    pub new_score: f64,
    /// manual：用户直接指定；ai_regrade：AI 按说明重判
    pub method: String,
    pub reason: String,
    pub created_at: String,
}

/// 判分结果项（API-013/014）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GradingItem {
    pub question_id: String,
    pub score: f64,
    pub max_score: f64,
    pub standard_answer: String,
    pub reasoning: String,
    pub adjustments: Vec<ScoreAdjustment>,
}
