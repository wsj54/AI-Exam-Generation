//! 试卷内容结构（`paper.content_json` 契约 v1）。
//!
//! 字段契约由用户 2026-12-16 确认：`framework` + `questions`，每题含
//! `id`/`type`/`score`/`stem`/`options`/`answer`/`criteria`/`media`。
//! 变更本结构必须同步 ARCHITECTURE ENT-01、storage 与前端渲染。

use serde::{Deserialize, Serialize};

/// 题型白名单（DC-004）：v1 仅支持单选、填空、简答、论述。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuestionType {
    SingleChoice,
    FillInBlank,
    ShortAnswer,
    Essay,
}

impl QuestionType {
    /// v1 支持的题型标识（用于参数阶段的拦截与提示，ADJ-003）。
    pub const SUPPORTED: [&'static str; 4] = [
        "single_choice",
        "fill_in_blank",
        "short_answer",
        "essay",
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            QuestionType::SingleChoice => "single_choice",
            QuestionType::FillInBlank => "fill_in_blank",
            QuestionType::ShortAnswer => "short_answer",
            QuestionType::Essay => "essay",
        }
    }

    /// 主观题：必须有评分标准（DC-003）。
    pub fn is_subjective(self) -> bool {
        matches!(self, QuestionType::ShortAnswer | QuestionType::Essay)
    }
}

/// 框架条目：题型、题量与每题分值（BR-002 先框架后题目）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameworkSection {
    /// 章节名，如「一、单项选择题」
    pub section: String,
    #[serde(rename = "type")]
    pub question_type: QuestionType,
    pub count: u32,
    pub score_per_question: f64,
}

/// 媒体引用类型（图片题 / 听力题）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Image,
    Audio,
}

/// 本机资源引用：只存路径，不内嵌文件（BR-024）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaRef {
    pub kind: MediaKind,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// 答案：客观题为单值字符串，填空题为答案数组（每空一项）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AnswerValue {
    Single(String),
    Multiple(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Question {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type")]
    pub question_type: QuestionType,
    pub score: f64,
    pub stem: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    pub answer: AnswerValue,
    /// 主观题评分标准（必填）；客观题可为空
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub criteria: Option<String>,
    /// 客观题判分策略（BR-004）：缺省 all_or_nothing；fill_in_blank 可选 per_blank
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strategy: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<MediaRef>,
}

/// 试卷内容：框架 + 题目。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PaperContent {
    pub framework: Vec<FrameworkSection>,
    pub questions: Vec<Question>,
}

impl PaperContent {
    /// 框架声明的总分（题量 × 每题分值）。
    pub fn framework_total_score(&self) -> f64 {
        self.framework
            .iter()
            .map(|section| section.count as f64 * section.score_per_question)
            .sum()
    }

    /// 题目实际分值之和。
    pub fn questions_total_score(&self) -> f64 {
        self.questions.iter().map(|question| question.score).sum()
    }
}
