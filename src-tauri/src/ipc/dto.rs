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

/// 试卷详情（API-006）：`content` 为预览结构，**不含答案与评分标准**（DEC-005 / PG-002）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaperDetail {
    pub id: String,
    pub name: String,
    pub stage: String,
    pub subject: String,
    pub difficulty: String,
    pub total_score: f64,
    pub duration_minutes: i64,
    pub listen_max_plays: Option<i64>,
    /// 已剔除 answer / criteria 的 `framework + questions` 预览
    pub content: serde_json::Value,
    pub has_draft: bool,
    pub created_at: String,
    pub updated_at: String,
    /// 缺失的本机资源路径（BR-024 / ST-204）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub missing_resources: Vec<String>,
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

impl ExamStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ExamStatus::Answering => "answering",
            ExamStatus::Submitted => "submitted",
            ExamStatus::Grading => "grading",
            ExamStatus::Pending => "pending",
            ExamStatus::Graded => "graded",
        }
    }

    pub fn from_db(raw: &str) -> Option<Self> {
        match raw {
            "answering" => Some(ExamStatus::Answering),
            "submitted" => Some(ExamStatus::Submitted),
            "grading" => Some(ExamStatus::Grading),
            "pending" => Some(ExamStatus::Pending),
            "graded" => Some(ExamStatus::Graded),
            _ => None,
        }
    }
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
    /// 缺失的本机资源路径（BR-024）；前端按题目 media.path 匹配提示
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub missing_resources: Vec<String>,
}

/// 试卷历史答卷摘要（API-007b）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamSummary {
    pub id: String,
    pub paper_id: String,
    pub status: ExamStatus,
    pub started_at: String,
    pub deadline_at: String,
    pub submitted_at: Option<String>,
    pub total_score: Option<f64>,
}

/// 答卷详情（API-007c）：含判分结果与改分历史。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamDetail {
    pub id: String,
    pub paper_id: String,
    pub paper_name: String,
    pub status: ExamStatus,
    pub started_at: String,
    pub deadline_at: String,
    pub submitted_at: Option<String>,
    pub answers: serde_json::Value,
    pub listen_usage: serde_json::Value,
    pub total_score: Option<f64>,
    pub items: Vec<GradingItem>,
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
    #[serde(default)]
    pub adjustments: Vec<ScoreAdjustment>,
}

/// 草稿保存回执（API-009）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DraftSaved {
    pub saved_at: String,
}

/* ------------------------------------------------------------------ */
/* 出卷（API-001～004，AI-302 / AI-305）                                 */
/* ------------------------------------------------------------------ */

pub use crate::domain::generation::paper::FrameworkSection;

/// 出卷参数中的一条题型结构。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SectionSpec {
    #[serde(rename = "type")]
    pub question_type: String,
    pub count: u32,
    pub score_per_question: f64,
}

/// 出卷定参入参：全部可选，缺失项由系统追问（BR-001）。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GenerationStartInput {
    pub stage: Option<String>,
    pub subject: Option<String>,
    pub total_score: Option<f64>,
    pub duration_minutes: Option<u32>,
    pub difficulty: Option<String>,
    pub sections: Option<Vec<SectionSpec>>,
    pub has_listening: Option<bool>,
    pub listen_max_plays: Option<u32>,
}

/// `generation_start` 返回：缺信息时返回 `missing_fields` 并继续追问；齐全时创建会话并启动任务。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationStartResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    pub missing_fields: Vec<String>,
}

/// 归一化后的出卷参数视图。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationParamsView {
    pub stage: String,
    pub subject: String,
    pub total_score: f64,
    pub duration_minutes: u32,
    pub difficulty: String,
    pub sections: Vec<SectionSpec>,
    pub has_listening: bool,
    pub listen_max_plays: Option<u32>,
}

/// 核验发现的问题条目（BR-003）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerifyIssue {
    #[serde(default)]
    pub question_id: String,
    #[serde(default)]
    pub issue_type: String,
    #[serde(default)]
    pub description: String,
}

/// 最近一次进度（DC-009）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationProgressInfo {
    pub stage: String,
    pub round: Option<u32>,
    pub message: String,
}

/// 出卷会话视图（`generation_get`）：界面据此渲染框架卡片、进度与暂停态。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationSessionView {
    pub session_id: String,
    pub status: String,
    pub params: GenerationParamsView,
    pub framework: Option<Vec<FrameworkSection>>,
    pub paper_id: Option<String>,
    pub verify_issues: Vec<VerifyIssue>,
    pub error_message: Option<String>,
    pub last_progress: Option<GenerationProgressInfo>,
}

/// `generation_confirm_framework` 返回的任务句柄。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationTaskAck {
    pub task_id: String,
}

/* ------------------------------------------------------------------ */
/* 判分（API-011～014，AI-501 / AI-502）                                 */
/* ------------------------------------------------------------------ */

/// 判分任务提交结果：`immediate=false`（稍后补算）时只转待判分，无任务。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GradingStartResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    pub status: ExamStatus,
}

/* ------------------------------------------------------------------ */
/* AI 对话（API-015/016，AI-601）                                       */
/* ------------------------------------------------------------------ */

/// 对话消息视图（ENT-04）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessageView {
    pub id: String,
    pub paper_id: String,
    pub role: String,
    pub content: String,
    pub context_attached: bool,
    pub created_at: String,
}

/// 对话上下文视图：当前阶段决定是否护栏受限（BR-007/008）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatContextView {
    pub paper_id: String,
    /// restricted：作答中 / 已交卷待判分；free：判分结束后或未作答
    pub phase: String,
    pub messages: Vec<ChatMessageView>,
}

/// `chat_send` 返回：提交异步回复任务，回复经 `chat.reply` 事件推送。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSendResult {
    pub task_id: String,
    pub user_message_id: String,
}
