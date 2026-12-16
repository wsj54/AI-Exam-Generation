//! 出卷会话（ENT-08）：参数归一化、会话持久化与视图（AI-302）。

use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::paper::{PaperContent, Question};
use super::validator::{normalize_params, GenerationParams};
use crate::ipc::dto::{
    FrameworkSection, GenerationParamsView, GenerationProgressInfo, GenerationSessionView,
    GenerationStartInput, SectionSpec, VerifyIssue,
};
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::time;
use crate::storage::{repositories as repo, Database};

pub const STATUS_GENERATING_FRAMEWORK: &str = "generating_framework";
pub const STATUS_FRAMEWORK_READY: &str = "framework_ready";
pub const STATUS_GENERATING_PAPER: &str = "generating_paper";
pub const STATUS_PAUSED_FAILED: &str = "paused_failed";
pub const STATUS_PAUSED_VERIFY: &str = "paused_verify";
pub const STATUS_SAVED: &str = "saved";
pub const STATUS_CANCELLED: &str = "cancelled";

static SESSION_SEQ: AtomicU64 = AtomicU64::new(0);

pub fn new_session_id(now: i64) -> String {
    let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("gen-{now}-{seq}")
}

fn invalid_value(message: impl Into<String>) -> AppError {
    AppError::Api(ApiError::with_message(ErrorCode::InvalidValue, message))
}

fn session_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::SessionNotFound,
        format!("出卷会话不存在：{id}"),
    ))
}

/// 判断必要信息（BR-001）是否缺失，返回字段键列表。
pub fn missing_fields(input: &GenerationStartInput) -> Vec<&'static str> {
    let mut missing = Vec::new();
    let empty = |value: &Option<String>| value.as_deref().map(str::trim).unwrap_or("").is_empty();

    if empty(&input.stage) {
        missing.push("stage");
    }
    if empty(&input.subject) {
        missing.push("subject");
    }
    if input.total_score.is_none() {
        missing.push("total_score");
    }
    if input.duration_minutes.is_none() {
        missing.push("duration_minutes");
    }
    if empty(&input.difficulty) {
        missing.push("difficulty");
    }
    if input.sections.as_ref().map(|sections| sections.is_empty()).unwrap_or(true) {
        missing.push("sections");
    }
    if input.has_listening == Some(true) && input.listen_max_plays.is_none() {
        missing.push("listen_max_plays");
    }
    missing
}

/// 校验并归一化参数（DC-004 题型白名单、范围校验、分值合计）。
pub fn normalize_generation_input(
    input: &GenerationStartInput,
) -> Result<GenerationParamsView, AppError> {
    let stage = input.stage.as_deref().unwrap_or("").trim().to_string();
    let subject = input.subject.as_deref().unwrap_or("").trim().to_string();
    let difficulty = input.difficulty.as_deref().unwrap_or("").trim().to_string();
    let total_score = input.total_score.unwrap_or(0.0);
    let duration_minutes = input.duration_minutes.unwrap_or(0);
    let sections = input.sections.clone().unwrap_or_default();

    let question_types: Vec<String> = sections
        .iter()
        .map(|section| section.question_type.trim().to_string())
        .collect();

    let normalized_types = normalize_params(&GenerationParams {
        stage: stage.clone(),
        subject: subject.clone(),
        total_score,
        duration_minutes,
        difficulty: difficulty.clone(),
        question_types,
        has_listening: input.has_listening.unwrap_or(false),
        listen_max_plays: input.listen_max_plays,
    })?;

    let mut clean_sections = Vec::with_capacity(sections.len());
    for (index, section) in sections.iter().enumerate() {
        if section.count == 0 {
            return Err(invalid_value(format!("第 {} 个题型结构的题量必须大于 0", index + 1)));
        }
        if section.score_per_question <= 0.0 {
            return Err(invalid_value(format!(
                "第 {} 个题型结构的每题分值必须大于 0",
                index + 1
            )));
        }
        clean_sections.push(SectionSpec {
            question_type: normalized_types[index].as_str().to_string(),
            count: section.count,
            score_per_question: section.score_per_question,
        });
    }

    let sum: f64 = clean_sections
        .iter()
        .map(|section| section.count as f64 * section.score_per_question)
        .sum();
    if (sum - total_score).abs() > 1e-6 {
        return Err(invalid_value(format!(
            "题型结构分值合计 {sum} 与总分 {total_score} 不一致"
        )));
    }

    let has_listening = input.has_listening.unwrap_or(false);
    Ok(GenerationParamsView {
        stage,
        subject,
        total_score,
        duration_minutes,
        difficulty,
        sections: clean_sections,
        has_listening,
        listen_max_plays: if has_listening {
            input.listen_max_plays
        } else {
            None
        },
    })
}

/// 创建出卷会话（状态：生成框架中）。
pub fn create_session(
    db: &Database,
    params: &GenerationParamsView,
    now: i64,
) -> Result<String, AppError> {
    let id = new_session_id(now);
    let row = repo::GenerationSessionRow {
        id: id.clone(),
        status: STATUS_GENERATING_FRAMEWORK.to_string(),
        params_json: serde_json::to_string(params).unwrap_or_else(|_| "{}".to_string()),
        framework_json: None,
        partial_json: None,
        paper_id: None,
    };
    db.with_conn(|conn| repo::insert_generation_session(conn, &row))?;
    Ok(id)
}

pub fn load_row(db: &Database, session_id: &str) -> Result<repo::GenerationSessionRow, AppError> {
    db.with_conn(|conn| repo::get_generation_session(conn, session_id))?
        .ok_or_else(|| session_not_found(session_id))
}

pub fn save_row(db: &Database, row: &repo::GenerationSessionRow) -> Result<(), AppError> {
    db.with_conn(|conn| repo::save_generation_session(conn, row))
}

/// 会话的 partial_json 结构。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SessionPartial {
    #[serde(default)]
    pub phase: String,
    #[serde(default)]
    pub progress: Option<GenerationProgressInfo>,
    #[serde(default)]
    pub verify_issues: Vec<VerifyIssue>,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub verify_round: u32,
    #[serde(default)]
    pub completed_sections: usize,
    #[serde(default)]
    pub current_paper: Option<PaperContent>,
}

impl SessionPartial {
    pub fn from_row(row: &repo::GenerationSessionRow) -> Self {
        row.partial_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<SessionPartial>(raw).ok())
            .unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".to_string())
    }
}

pub fn parse_params(params_json: &str) -> Result<GenerationParamsView, AppError> {
    serde_json::from_str::<GenerationParamsView>(params_json)
        .map_err(|e| AppError::Storage(format!("出卷参数解析失败：{e}")))
}

pub fn parse_framework(row: &repo::GenerationSessionRow) -> Option<Vec<FrameworkSection>> {
    row.framework_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Vec<FrameworkSection>>(raw).ok())
}

/// 会话视图（供界面渲染）。
pub fn view(db: &Database, session_id: &str) -> Result<GenerationSessionView, AppError> {
    let row = load_row(db, session_id)?;
    let params = parse_params(&row.params_json)?;
    let framework = parse_framework(&row);
    let partial = SessionPartial::from_row(&row);

    Ok(GenerationSessionView {
        session_id: row.id,
        status: row.status,
        params,
        framework,
        paper_id: row.paper_id,
        verify_issues: partial.verify_issues,
        error_message: partial.error_message,
        last_progress: partial.progress,
    })
}

/// 框架 JSON 的合法性校验：题型枚举、题量/分值、合计等于总分。
pub fn validate_framework(
    framework: &[FrameworkSection],
    total_score: f64,
) -> Vec<String> {
    let mut errors = Vec::new();
    if framework.is_empty() {
        errors.push("框架不能为空".to_string());
    }
    let mut sum = 0.0;
    for (index, section) in framework.iter().enumerate() {
        if section.section.trim().is_empty() {
            errors.push(format!("第 {} 个大题缺少标题", index + 1));
        }
        if section.count == 0 {
            errors.push(format!("第 {} 个大题题量必须大于 0", index + 1));
        }
        if section.score_per_question <= 0.0 {
            errors.push(format!("第 {} 个大题每题分值必须大于 0", index + 1));
        }
        sum += section.count as f64 * section.score_per_question;
    }
    if (sum - total_score).abs() > 1e-6 {
        errors.push(format!("框架分值合计 {sum} 与总分 {total_score} 不一致"));
    }
    errors
}

/// 序列化辅助：把 Value 转为字符串（用于把框架/参数写入提示词）。
pub fn value_to_string(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
}

/// 构造题目占位以复用结构校验（校验单题时使用）。
pub fn single_question_content(question: &Question) -> PaperContent {
    PaperContent {
        framework: Vec::new(),
        questions: vec![question.clone()],
    }
}

/// 当前时间的 ISO 字符串辅助。
pub fn now_iso() -> String {
    time::to_iso(time::now_unix())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_input() -> GenerationStartInput {
        GenerationStartInput {
            stage: Some("初中".into()),
            subject: Some("物理".into()),
            total_score: Some(100.0),
            duration_minutes: Some(90),
            difficulty: Some("中等".into()),
            sections: Some(vec![
                SectionSpec {
                    question_type: "single_choice".into(),
                    count: 10,
                    score_per_question: 6.0,
                },
                SectionSpec {
                    question_type: "short_answer".into(),
                    count: 4,
                    score_per_question: 10.0,
                },
            ]),
            has_listening: None,
            listen_max_plays: None,
        }
    }

    #[test]
    fn missing_fields_reports_each_required_item() {
        let empty = GenerationStartInput::default();
        assert_eq!(
            missing_fields(&empty),
            vec![
                "stage",
                "subject",
                "total_score",
                "duration_minutes",
                "difficulty",
                "sections"
            ]
        );

        let mut input = base_input();
        input.stage = None;
        input.difficulty = Some("  ".into());
        assert_eq!(missing_fields(&input), vec!["stage", "difficulty"]);
    }

    #[test]
    fn listening_requires_play_count() {
        let mut input = base_input();
        input.has_listening = Some(true);
        assert_eq!(missing_fields(&input), vec!["listen_max_plays"]);

        input.listen_max_plays = Some(2);
        assert!(missing_fields(&input).is_empty());
    }

    #[test]
    fn normalize_accepts_valid_input() {
        let view = normalize_generation_input(&base_input()).expect("应通过");
        assert_eq!(view.sections.len(), 2);
        assert_eq!(view.sections[0].question_type, "single_choice");
        assert!(!view.has_listening);
        assert!(view.listen_max_plays.is_none());
    }

    #[test]
    fn normalize_rejects_out_of_scope_type() {
        let mut input = base_input();
        input.sections = Some(vec![SectionSpec {
            question_type: "multiple_choice".into(),
            count: 10,
            score_per_question: 10.0,
        }]);
        let err: ApiError = normalize_generation_input(&input).unwrap_err().into();
        assert_eq!(err.code, ErrorCode::OutOfScopeType);
        assert!(err.message.contains("single_choice"));
    }

    #[test]
    fn normalize_rejects_score_total_mismatch() {
        let mut input = base_input();
        input.total_score = Some(120.0);
        let err: ApiError = normalize_generation_input(&input).unwrap_err().into();
        assert_eq!(err.code, ErrorCode::InvalidValue);
        assert!(err.message.contains("不一致"));
    }

    #[test]
    fn validate_framework_checks_total() {
        let framework = vec![FrameworkSection {
            section: "一、单选题".into(),
            question_type: super::super::paper::QuestionType::SingleChoice,
            count: 10,
            score_per_question: 6.0,
        }];
        assert!(validate_framework(&framework, 60.0).is_empty());
        assert!(!validate_framework(&framework, 100.0).is_empty());
    }
}
