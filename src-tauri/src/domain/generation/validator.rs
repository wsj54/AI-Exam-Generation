//! 试卷结构校验与出卷参数归一化（DC-003 / DC-004）。
//!
//! 纯逻辑：不调用模型、不访问数据库，供 MOD-01 编排与测试直接使用。

use serde::Serialize;
use serde_json::json;

use super::paper::{AnswerValue, PaperContent, QuestionType};
use crate::ipc::{ApiError, ErrorCode};

/// 单条校验问题；`path` 指向具体字段，便于在界面上定位。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Issue {
    pub path: String,
    pub message: String,
}

impl Issue {
    fn new(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            message: message.into(),
        }
    }
}

const SCORE_EPSILON: f64 = 1e-6;

/// 统计题干中的填空位：连续两个及以上下划线（含全角）记为一空。
pub fn blank_count(stem: &str) -> usize {
    let mut total = 0;
    let mut run = 0;

    for ch in stem.chars() {
        if ch == '_' || ch == '＿' {
            run += 1;
        } else {
            if run >= 2 {
                total += 1;
            }
            run = 0;
        }
    }
    if run >= 2 {
        total += 1;
    }
    total
}

/// 校验整卷结构，返回全部问题（空表示通过）。
pub fn validate_paper(content: &PaperContent, total_score: f64) -> Vec<Issue> {
    let mut issues = Vec::new();

    if content.framework.is_empty() {
        issues.push(Issue::new("framework", "试卷框架不能为空"));
    }
    for (index, section) in content.framework.iter().enumerate() {
        let path = format!("framework[{index}]");
        if section.section.trim().is_empty() {
            issues.push(Issue::new(format!("{path}.section"), "章节名称不能为空"));
        }
        if section.count == 0 {
            issues.push(Issue::new(format!("{path}.count"), "题量必须大于 0"));
        }
        if section.score_per_question <= 0.0 {
            issues.push(Issue::new(
                format!("{path}.score_per_question"),
                "每题分值必须大于 0",
            ));
        }
    }

    if content.questions.is_empty() {
        issues.push(Issue::new("questions", "试卷题目不能为空"));
    }

    let mut seen_ids: Vec<&str> = Vec::new();
    for (index, question) in content.questions.iter().enumerate() {
        let path = format!("questions[{index}]");

        if question.id.trim().is_empty() {
            issues.push(Issue::new(format!("{path}.id"), "题目 id 不能为空"));
        } else if seen_ids.contains(&question.id.as_str()) {
            issues.push(Issue::new(
                format!("{path}.id"),
                format!("题目 id 重复：{}", question.id),
            ));
        } else {
            seen_ids.push(question.id.as_str());
        }

        if question.stem.trim().is_empty() {
            issues.push(Issue::new(format!("{path}.stem"), "题干不能为空"));
        }
        if question.score <= 0.0 {
            issues.push(Issue::new(format!("{path}.score"), "题目分值必须大于 0"));
        }

        match question.question_type {
            QuestionType::SingleChoice => {
                match &question.options {
                    Some(options) if options.len() >= 2 => {}
                    _ => issues.push(Issue::new(
                        format!("{path}.options"),
                        "单选题至少需要 2 个选项",
                    )),
                }
                match &question.answer {
                    AnswerValue::Single(answer) if !answer.trim().is_empty() => {}
                    _ => issues.push(Issue::new(
                        format!("{path}.answer"),
                        "单选题答案必须是非空字符串",
                    )),
                }
            }
            QuestionType::FillInBlank => {
                let blanks = blank_count(&question.stem);
                match &question.answer {
                    AnswerValue::Multiple(answers) if !answers.is_empty() => {
                        if answers.iter().any(|item| item.trim().is_empty()) {
                            issues.push(Issue::new(
                                format!("{path}.answer"),
                                "填空题答案不能存在空项",
                            ));
                        }
                        if answers.len() != blanks {
                            issues.push(Issue::new(
                                format!("{path}.answer"),
                                format!(
                                    "填空数量与答案数量不一致：题干 {blanks} 空，答案 {} 个",
                                    answers.len()
                                ),
                            ));
                        }
                    }
                    _ => issues.push(Issue::new(
                        format!("{path}.answer"),
                        "填空题答案必须是答案数组",
                    )),
                }
            }
            QuestionType::ShortAnswer | QuestionType::Essay => {
                match &question.criteria {
                    Some(criteria) if !criteria.trim().is_empty() => {}
                    _ => issues.push(Issue::new(
                        format!("{path}.criteria"),
                        "主观题必须包含评分标准",
                    )),
                }
            }
        }
    }

    let actual_total = content.questions_total_score();
    if (actual_total - total_score).abs() > SCORE_EPSILON {
        issues.push(Issue::new(
            "questions",
            format!("题目分值合计 {actual_total} 与总分 {total_score} 不一致"),
        ));
    }

    let framework_total = content.framework_total_score();
    if (framework_total - total_score).abs() > SCORE_EPSILON {
        issues.push(Issue::new(
            "framework",
            format!("框架分值合计 {framework_total} 与总分 {total_score} 不一致"),
        ));
    }

    issues
}

/// 把结构问题转换为对外的 `STRUCTURE_INVALID`，细节随 `details.issues` 返回。
pub fn structure_error(issues: &[Issue]) -> ApiError {
    ApiError::with_message(
        ErrorCode::StructureInvalid,
        format!("试卷结构校验未通过（{} 处问题）", issues.len()),
    )
    .with_details(json!({ "issues": issues }))
}

/// 出卷参数（对话定参产出，BR-001）。
#[derive(Debug, Clone, PartialEq)]
pub struct GenerationParams {
    pub stage: String,
    pub subject: String,
    pub total_score: f64,
    pub duration_minutes: u32,
    pub difficulty: String,
    /// 原始题型标识，用于白名单拦截（DC-004）
    pub question_types: Vec<String>,
    pub has_listening: bool,
    pub listen_max_plays: Option<u32>,
}

/// 参数范围：总分与限时的合理区间（防止模型产出离谱试卷）。
const MIN_TOTAL_SCORE: f64 = 1.0;
const MAX_TOTAL_SCORE: f64 = 300.0;
const MIN_DURATION_MINUTES: u32 = 1;
const MAX_DURATION_MINUTES: u32 = 600;
const MAX_LISTEN_PLAYS: u32 = 5;

fn parse_type(raw: &str) -> Option<QuestionType> {
    match raw {
        "single_choice" => Some(QuestionType::SingleChoice),
        "fill_in_blank" => Some(QuestionType::FillInBlank),
        "short_answer" => Some(QuestionType::ShortAnswer),
        "essay" => Some(QuestionType::Essay),
        _ => None,
    }
}

/// 校验并归一化出卷参数；题型超出白名单时在进入生成前拦截（DC-004、ADJ-003）。
pub fn normalize_params(params: &GenerationParams) -> Result<Vec<QuestionType>, ApiError> {
    if params.stage.trim().is_empty() {
        return Err(ApiError::with_message(ErrorCode::InvalidValue, "学习阶段不能为空"));
    }
    if params.subject.trim().is_empty() {
        return Err(ApiError::with_message(ErrorCode::InvalidValue, "科目不能为空"));
    }
    if params.difficulty.trim().is_empty() {
        return Err(ApiError::with_message(ErrorCode::InvalidValue, "难度不能为空"));
    }
    if !(MIN_TOTAL_SCORE..=MAX_TOTAL_SCORE).contains(&params.total_score) {
        return Err(ApiError::with_message(
            ErrorCode::InvalidValue,
            format!("总分需在 {MIN_TOTAL_SCORE}～{MAX_TOTAL_SCORE} 之间"),
        ));
    }
    if !(MIN_DURATION_MINUTES..=MAX_DURATION_MINUTES).contains(&params.duration_minutes) {
        return Err(ApiError::with_message(
            ErrorCode::InvalidValue,
            format!("限时需在 {MIN_DURATION_MINUTES}～{MAX_DURATION_MINUTES} 分钟之间"),
        ));
    }
    if params.question_types.is_empty() {
        return Err(ApiError::with_message(
            ErrorCode::InvalidValue,
            "题型结构不能为空",
        ));
    }

    let mut normalized = Vec::with_capacity(params.question_types.len());
    for raw in &params.question_types {
        match parse_type(raw.trim()) {
            Some(question_type) => normalized.push(question_type),
            None => {
                return Err(ApiError::with_message(
                    ErrorCode::OutOfScopeType,
                    format!(
                        "暂不支持题型「{raw}」，可用题型：{}",
                        QuestionType::SUPPORTED.join("、")
                    ),
                ))
            }
        }
    }

    if params.has_listening {
        match params.listen_max_plays {
            Some(plays) if (1..=MAX_LISTEN_PLAYS).contains(&plays) => {}
            _ => {
                return Err(ApiError::with_message(
                    ErrorCode::InvalidValue,
                    format!("含听力题时必须确认播放次数（1～{MAX_LISTEN_PLAYS} 次）"),
                ))
            }
        }
    }

    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::generation::paper::{
        AnswerValue, FrameworkSection, MediaKind, MediaRef, Question,
    };

    fn valid_content() -> PaperContent {
        PaperContent {
            framework: vec![
                FrameworkSection {
                    section: "一、单项选择题".into(),
                    question_type: QuestionType::SingleChoice,
                    count: 1,
                    score_per_question: 3.0,
                },
                FrameworkSection {
                    section: "二、填空题".into(),
                    question_type: QuestionType::FillInBlank,
                    count: 1,
                    score_per_question: 4.0,
                },
                FrameworkSection {
                    section: "三、简答题".into(),
                    question_type: QuestionType::ShortAnswer,
                    count: 1,
                    score_per_question: 6.0,
                },
            ],
            questions: vec![
                Question {
                    id: "q1".into(),
                    question_type: QuestionType::SingleChoice,
                    score: 3.0,
                    stem: "下列哪项正确？".into(),
                    options: Some(vec!["A. 甲".into(), "B. 乙".into()]),
                    answer: AnswerValue::Single("A".into()),
                    criteria: None,
                    strategy: None,
                    media: None,
                },
                Question {
                    id: "q2".into(),
                    question_type: QuestionType::FillInBlank,
                    score: 4.0,
                    stem: "光速约为 ____ m/s，声速约为 ____ m/s。".into(),
                    options: None,
                    answer: AnswerValue::Multiple(vec!["3e8".into(), "340".into()]),
                    criteria: None,
                    strategy: None,
                    media: None,
                },
                Question {
                    id: "q3".into(),
                    question_type: QuestionType::ShortAnswer,
                    score: 6.0,
                    stem: "简述牛顿第一定律。".into(),
                    options: None,
                    answer: AnswerValue::Single("参考：惯性定律……".into()),
                    criteria: Some("答出定律内容 4 分，举例 2 分".into()),
                    strategy: None,
                    media: Some(MediaRef {
                        kind: MediaKind::Image,
                        path: "C:/tmp/a.png".into(),
                        note: Some("示意图".into()),
                    }),
                },
            ],
        }
    }

    #[test]
    fn blank_count_recognizes_blank_runs() {
        assert_eq!(blank_count("____ 与 ____"), 2);
        assert_eq!(blank_count("只有一个 _ 不算"), 0);
        assert_eq!(blank_count("行尾 ____"), 1);
        assert_eq!(blank_count("全角＿＿也算"), 1);
        assert_eq!(blank_count("没有空位"), 0);
    }

    #[test]
    fn valid_paper_passes() {
        let issues = validate_paper(&valid_content(), 13.0);
        assert!(issues.is_empty(), "合法试卷不应有问题：{issues:?}");
    }

    #[test]
    fn total_score_mismatch_is_reported() {
        let issues = validate_paper(&valid_content(), 100.0);
        assert!(issues
            .iter()
            .any(|issue| issue.message.contains("与总分 100 不一致")));
    }

    #[test]
    fn fill_in_blank_count_must_match_answers() {
        let mut content = valid_content();
        content.questions[1].answer = AnswerValue::Multiple(vec!["3e8".into()]);
        let issues = validate_paper(&content, 13.0);
        assert!(issues
            .iter()
            .any(|issue| issue.message.contains("填空数量与答案数量不一致")));
    }

    #[test]
    fn subjective_requires_criteria() {
        let mut content = valid_content();
        content.questions[2].criteria = None;
        let issues = validate_paper(&content, 13.0);
        assert!(issues.iter().any(|issue| issue.path.ends_with(".criteria")));
    }

    #[test]
    fn duplicate_ids_are_rejected() {
        let mut content = valid_content();
        content.questions[1].id = "q1".into();
        let issues = validate_paper(&content, 13.0);
        assert!(issues.iter().any(|issue| issue.message.contains("题目 id 重复")));
    }

    #[test]
    fn single_choice_needs_options() {
        let mut content = valid_content();
        content.questions[0].options = Some(vec!["A".into()]);
        let issues = validate_paper(&content, 13.0);
        assert!(issues.iter().any(|issue| issue.path.ends_with(".options")));
    }

    #[test]
    fn structure_error_maps_to_structure_invalid() {
        let issues = vec![Issue::new("questions[0].score", "分值必须大于 0")];
        let api = structure_error(&issues);
        assert_eq!(api.code, ErrorCode::StructureInvalid);
        assert!(!api.retryable);
        assert!(api.details.is_some());
    }

    fn base_params() -> GenerationParams {
        GenerationParams {
            stage: "初中".into(),
            subject: "物理".into(),
            total_score: 100.0,
            duration_minutes: 90,
            difficulty: "中等".into(),
            question_types: vec!["single_choice".into(), "short_answer".into()],
            has_listening: false,
            listen_max_plays: None,
        }
    }

    #[test]
    fn normalize_accepts_supported_types() {
        let types = normalize_params(&base_params()).expect("参数应通过");
        assert_eq!(
            types,
            vec![QuestionType::SingleChoice, QuestionType::ShortAnswer]
        );
    }

    #[test]
    fn multiple_choice_is_blocked_before_generation() {
        let mut params = base_params();
        params.question_types = vec!["multiple_choice".into()];
        let err = normalize_params(&params).expect_err("范围外题型必须拦截");
        assert_eq!(err.code, ErrorCode::OutOfScopeType);
        assert!(err.message.contains("single_choice"));
    }

    #[test]
    fn listening_requires_play_count() {
        let mut params = base_params();
        params.has_listening = true;
        params.listen_max_plays = None;
        let err = normalize_params(&params).expect_err("含听力时必须确认次数");
        assert_eq!(err.code, ErrorCode::InvalidValue);

        params.listen_max_plays = Some(2);
        assert!(normalize_params(&params).is_ok());
    }

    #[test]
    fn out_of_range_values_are_rejected() {
        let mut params = base_params();
        params.total_score = 0.0;
        assert_eq!(
            normalize_params(&params).unwrap_err().code,
            ErrorCode::InvalidValue
        );

        params = base_params();
        params.duration_minutes = 0;
        assert_eq!(
            normalize_params(&params).unwrap_err().code,
            ErrorCode::InvalidValue
        );

        params = base_params();
        params.stage = "  ".into();
        assert_eq!(
            normalize_params(&params).unwrap_err().code,
            ErrorCode::InvalidValue
        );
    }
}
