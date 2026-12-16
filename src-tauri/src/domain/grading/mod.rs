//! MOD-04 判分与改分（AI-501 / AI-502）：
//! 客观题规则判分、主观题 AI 判分、待判分状态机、改分留痕与改题重判（DEC-011/015/025）。

pub mod rules;

use std::sync::atomic::{AtomicU64, Ordering};

use serde::Deserialize;
use serde_json::{json, Value};

use self::rules::{answer_text, grade_objective};
use crate::ai::{prompts, CompletionProvider};
use crate::domain::generation::paper::{AnswerValue, PaperContent, Question, QuestionType};
use crate::domain::generation::validator::blank_count;
use crate::domain::settings::{resolve_for_purpose, Purpose};
use crate::ipc::dto::{ExamStatus, GradingItem, ScoreAdjustment};
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::{time, CredentialStore};
use crate::storage::{repositories as repo, Database};
use crate::tasks::Progress;

static CHANGE_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Deserialize)]
struct GradeResponse {
    score: f64,
    #[serde(default)]
    reasoning: String,
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn exam_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::ExamNotFound,
        format!("答卷不存在：{id}"),
    ))
}

fn not_judged() -> ApiError {
    ApiError::new(ErrorCode::NotJudged)
}

fn invalid_question(message: impl Into<String>) -> ApiError {
    ApiError::with_message(ErrorCode::InvalidQuestion, message)
}

fn parse_json_value(content: &str) -> Option<Value> {
    let trimmed = content.trim();
    let cleaned = trimmed
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(value) = serde_json::from_str::<Value>(cleaned) {
        return Some(value);
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&trimmed[start..=end]).ok()
}

fn load_exam(db: &Database, exam_id: &str) -> Result<repo::ExamRecordRow, AppError> {
    db.with_conn(|conn| repo::get_exam_record(conn, exam_id))?
        .ok_or_else(|| exam_not_found(exam_id))
}

fn load_paper_content(db: &Database, paper_id: &str) -> Result<PaperContent, AppError> {
    let paper = db
        .with_conn(|conn| repo::get_paper(conn, paper_id))?
        .ok_or_else(|| {
            AppError::Api(ApiError::with_message(
                ErrorCode::PaperNotFound,
                format!("试卷不存在：{paper_id}"),
            ))
        })?;
    serde_json::from_str::<PaperContent>(&paper.content_json)
        .map_err(|e| AppError::Storage(format!("试卷内容解析失败：{e}")))
}

fn parse_items(grading_json: Option<&str>) -> Vec<GradingItem> {
    grading_json
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|value| value.get("items").cloned())
        .and_then(|items| serde_json::from_value::<Vec<GradingItem>>(items).ok())
        .unwrap_or_default()
}

fn total_of(items: &[GradingItem]) -> f64 {
    round2(items.iter().map(|item| item.score).sum())
}

fn student_text(answer: &Value) -> String {
    match answer {
        Value::String(text) => text.clone(),
        Value::Array(list) => list
            .iter()
            .map(|item| item.as_str().unwrap_or_default().to_string())
            .collect::<Vec<_>>()
            .join("；"),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn parse_grade(content: &str) -> Result<GradeResponse, ApiError> {
    parse_json_value(content)
        .and_then(|value| serde_json::from_value::<GradeResponse>(value).ok())
        .ok_or_else(|| {
            ApiError::with_message(
                ErrorCode::AiInvalidJson,
                format!("判分结果无法解析（片段：{}）", crate::ai::summarize(content)),
            )
        })
}

/// 主观题判分：temperature=0、单题独立、完整评分标准（DC-006）。
async fn grade_subjective(
    ai: &dyn CompletionProvider,
    question: &Question,
    student_answer: &str,
    extra_instruction: Option<&str>,
) -> Result<(f64, String), ApiError> {
    let criteria = question
        .criteria
        .as_deref()
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| {
            ApiError::with_message(ErrorCode::InvalidQuestion, "主观题缺少评分标准")
        })?;

    let mut request = prompts::grade_request(
        question.score,
        &question.stem,
        &answer_text(&question.answer),
        criteria,
        student_answer,
    );
    if let Some(instruction) = extra_instruction {
        request
            .user
            .push_str(&format!("\n\n用户补充说明（判分时参考）：{instruction}"));
    }

    let completion = ai.complete_with(Purpose::Grading, request).await?;
    let parsed = parse_grade(&completion.content)?;
    if !parsed.score.is_finite() {
        return Err(ApiError::with_message(
            ErrorCode::AiInvalidJson,
            "判分结果分数不是有效数字",
        ));
    }
    let score = round2(parsed.score.clamp(0.0, question.score));
    Ok((score, parsed.reasoning))
}

/// 校验并开始判分（API-011 立即算分 / API-012 重试）。
pub fn ensure_grading_model_bound(
    db: &Database,
    store: &dyn CredentialStore,
) -> Result<(), AppError> {
    resolve_for_purpose(db, store, Purpose::Grading).map(|_| ())
}

/// 稍后补算：把已交卷答卷转为待判分（BR-005）。
pub fn mark_pending_deferred(db: &Database, exam_id: &str) -> Result<ExamStatus, AppError> {
    let exam = load_exam(db, exam_id)?;
    match ExamStatus::from_db(&exam.status) {
        Some(ExamStatus::Submitted) => {
            db.with_conn(|conn| repo::mark_exam_pending(conn, exam_id))?;
            Ok(ExamStatus::Pending)
        }
        Some(ExamStatus::Pending) => Ok(ExamStatus::Pending),
        _ => Err(AppError::Api(ApiError::with_message(
            ErrorCode::InvalidState,
            "当前答卷状态不能转为待判分",
        ))),
    }
}

/// 开始判分（立即算分）：仅已交卷或待判分的答卷可进入判分中。
pub fn begin_grading(db: &Database, exam_id: &str) -> Result<(), AppError> {
    let exam = load_exam(db, exam_id)?;
    match ExamStatus::from_db(&exam.status) {
        Some(ExamStatus::Submitted) | Some(ExamStatus::Pending) => {
            db.with_conn(|conn| repo::mark_exam_grading(conn, exam_id))?;
            Ok(())
        }
        _ => Err(AppError::Api(ApiError::new(ErrorCode::NotSubmitted))),
    }
}

/// 手动重试待判分（API-012）：仅待判分可重试。
pub fn begin_retry(db: &Database, exam_id: &str) -> Result<(), AppError> {
    let exam = load_exam(db, exam_id)?;
    match ExamStatus::from_db(&exam.status) {
        Some(ExamStatus::Pending) => {
            db.with_conn(|conn| repo::mark_exam_grading(conn, exam_id))?;
            Ok(())
        }
        _ => Err(AppError::Api(ApiError::new(ErrorCode::NotPending))),
    }
}

fn mark_pending_result(db: &Database, exam_id: &str, message: String) -> Value {
    let _ = db.with_conn(|conn| repo::mark_exam_pending(conn, exam_id));
    json!({ "exam_id": exam_id, "status": "pending", "error": message })
}

/// 判分任务（AI-501）：客观题规则 + 主观题逐题 AI 判分；任何一题失败转待判分，不写 0 分（DC-006）。
pub async fn run_grading_task(
    db: &Database,
    ai: &dyn CompletionProvider,
    progress: &Progress,
    exam_id: &str,
) -> Result<Value, ApiError> {
    let exam = load_exam(db, exam_id).map_err(ApiError::from)?;
    let content = load_paper_content(db, &exam.paper_id).map_err(ApiError::from)?;
    let answers: Value = serde_json::from_str(&exam.answers_json).unwrap_or(Value::Null);
    let total = content.questions.len();

    if total == 0 {
        return Ok(mark_pending_result(db, exam_id, "试卷没有题目".to_string()));
    }

    let mut items: Vec<GradingItem> = Vec::with_capacity(total);
    for (index, question) in content.questions.iter().enumerate() {
        let answer = answers
            .get(&question.id)
            .cloned()
            .unwrap_or(Value::Null);

        let (score, reasoning) = if let Some(objective) = grade_objective(question, &answer) {
            (round2(objective.score), objective.reasoning)
        } else {
            match grade_subjective(ai, question, &student_text(&answer), None).await {
                Ok(result) => result,
                Err(err) => {
                    return Ok(mark_pending_result(db, exam_id, err.message));
                }
            }
        };

        items.push(GradingItem {
            question_id: question.id.clone(),
            score,
            max_score: question.score,
            standard_answer: answer_text(&question.answer),
            reasoning,
            adjustments: Vec::new(),
        });
        progress.grading_progress((index + 1) as u32, total as u32);
    }

    let total_score = total_of(&items);
    let grading_json = json!({ "items": items }).to_string();
    db.with_conn(|conn| repo::mark_exam_graded(conn, exam_id, total_score, &grading_json))
        .map_err(ApiError::from)?;

    Ok(json!({ "exam_id": exam_id, "status": "graded" }))
}

fn load_adjustments(
    db: &Database,
    exam_id: &str,
    question_id: &str,
) -> Result<Vec<ScoreAdjustment>, AppError> {
    let changes = db.with_conn(|conn| repo::list_score_changes_by_exam(conn, exam_id))?;
    Ok(changes
        .into_iter()
        .filter(|change| change.question_id == question_id)
        .map(|change| ScoreAdjustment {
            old_score: change.old_score,
            new_score: change.new_score,
            method: change.method,
            reason: change.reason.unwrap_or_default(),
            created_at: change.created_at,
        })
        .collect())
}

fn insert_score_change(
    db: &Database,
    exam_id: &str,
    question_id: &str,
    old_score: f64,
    new_score: f64,
    method: &str,
    reason: &str,
) -> Result<(), AppError> {
    let seq = CHANGE_SEQ.fetch_add(1, Ordering::Relaxed);
    let now = time::now_unix();
    let row = repo::ScoreChangeRow {
        id: format!("sc-{now}-{seq}"),
        exam_id: exam_id.to_string(),
        question_id: question_id.to_string(),
        old_score,
        new_score,
        method: method.to_string(),
        reason: if reason.is_empty() {
            None
        } else {
            Some(reason.to_string())
        },
        created_at: time::to_iso(now),
    };
    db.with_conn(|conn| repo::insert_score_change(conn, &row))
}

/// 改分（API-013）：manual 直接指定分数；ai_regrade 由 AI 按说明重判。
/// 两种方式均保留旧分、新分与原因（BR-010/020）。
pub async fn adjust_score(
    db: &Database,
    ai: &dyn CompletionProvider,
    exam_id: &str,
    question_id: &str,
    method: &str,
    new_score: Option<f64>,
    reason: Option<&str>,
) -> Result<GradingItem, ApiError> {
    let exam = load_exam(db, exam_id).map_err(ApiError::from)?;
    if ExamStatus::from_db(&exam.status) != Some(ExamStatus::Graded) {
        return Err(not_judged());
    }

    let mut snapshot = exam
        .grading_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .unwrap_or_else(|| json!({ "items": [] }));
    let mut items = parse_items(exam.grading_json.as_deref());
    let index = items
        .iter()
        .position(|item| item.question_id == question_id)
        .ok_or_else(|| invalid_question("题目不在该答卷的判分结果中"))?;

    let old_score = items[index].score;
    let max_score = items[index].max_score;
    let reason_text = reason.unwrap_or("").trim().to_string();

    let (final_score, new_reasoning) = match method {
        "manual" => {
            let value = new_score.ok_or_else(|| {
                ApiError::with_message(ErrorCode::InvalidScore, "请填写新分数")
            })?;
            if !value.is_finite() || value < 0.0 || value > max_score {
                return Err(ApiError::with_message(
                    ErrorCode::InvalidScore,
                    format!("分数需在 0～{max_score} 之间"),
                ));
            }
            (round2(value), None)
        }
        "ai_regrade" => {
            if reason_text.is_empty() {
                return Err(ApiError::with_message(
                    ErrorCode::InvalidValue,
                    "AI 重新判分需要填写改分说明",
                ));
            }
            let content = load_paper_content(db, &exam.paper_id).map_err(ApiError::from)?;
            let question = content
                .questions
                .iter()
                .find(|question| question.id == question_id)
                .ok_or_else(|| invalid_question("试卷中不存在该题目"))?;
            let answers: Value = serde_json::from_str(&exam.answers_json).unwrap_or(Value::Null);
            let student = student_text(
                &answers
                    .get(&question_id.to_string())
                    .cloned()
                    .unwrap_or(Value::Null),
            );
            let (score, reasoning) =
                grade_subjective(ai, question, &student, Some(&reason_text)).await?;
            (score, Some(reasoning))
        }
        other => {
            return Err(ApiError::with_message(
                ErrorCode::InvalidValue,
                format!("未知的改分方式：{other}"),
            ));
        }
    };

    items[index].score = final_score;
    if let Some(reasoning) = new_reasoning {
        items[index].reasoning = reasoning;
    }

    insert_score_change(
        db,
        exam_id,
        question_id,
        old_score,
        final_score,
        method,
        &reason_text,
    )
    .map_err(ApiError::from)?;

    snapshot["items"] = serde_json::to_value(&items).unwrap_or(Value::Null);
    let total = total_of(&items);
    db.with_conn(|conn| {
        repo::update_exam_grading(conn, exam_id, total, &snapshot.to_string())
    })
    .map_err(ApiError::from)?;

    let mut result = items.remove(index);
    result.adjustments =
        load_adjustments(db, exam_id, question_id).map_err(ApiError::from)?;
    Ok(result)
}

/// 校验单题结构（改题入参）。
fn validate_question(question: &Question) -> Result<(), ApiError> {
    if question.stem.trim().is_empty() {
        return Err(invalid_question("题干不能为空"));
    }
    if question.score <= 0.0 {
        return Err(invalid_question("题目分值必须大于 0"));
    }
    match question.question_type {
        QuestionType::SingleChoice => {
            let options_ok = question
                .options
                .as_ref()
                .map(|options| options.len() >= 2)
                .unwrap_or(false);
            let answer_ok = matches!(&question.answer, AnswerValue::Single(text) if !text.trim().is_empty());
            if !options_ok || !answer_ok {
                return Err(invalid_question(
                    "单选题需要至少 2 个选项和非空字符串答案",
                ));
            }
        }
        QuestionType::FillInBlank => {
            let blanks = blank_count(&question.stem);
            match &question.answer {
                AnswerValue::Multiple(answers)
                    if !answers.is_empty() && answers.len() == blanks => {}
                _ => {
                    return Err(invalid_question(
                        "填空题答案数组长度必须等于题干空位数量",
                    ));
                }
            }
        }
        QuestionType::ShortAnswer | QuestionType::Essay => {
            let criteria_ok = question
                .criteria
                .as_deref()
                .map(|text| !text.trim().is_empty())
                .unwrap_or(false);
            if !criteria_ok {
                return Err(invalid_question("主观题必须包含评分标准"));
            }
        }
    }
    Ok(())
}

/// 改题并重判（API-014）：只改当前答卷的判分结果快照，不修改试卷内容（DEC-025、BR-009）。
pub async fn edit_question(
    db: &Database,
    ai: &dyn CompletionProvider,
    exam_id: &str,
    question_id: &str,
    question_value: Value,
) -> Result<GradingItem, ApiError> {
    let exam = load_exam(db, exam_id).map_err(ApiError::from)?;
    if ExamStatus::from_db(&exam.status) != Some(ExamStatus::Graded) {
        return Err(not_judged());
    }

    let mut new_question: Question = serde_json::from_value(question_value)
        .map_err(|e| invalid_question(format!("题目内容不符合约定：{e}")))?;
    new_question.id = question_id.to_string();
    validate_question(&new_question)?;

    let answers: Value = serde_json::from_str(&exam.answers_json).unwrap_or(Value::Null);
    let student_answer = answers
        .get(&question_id.to_string())
        .cloned()
        .unwrap_or(Value::Null);

    let (score, reasoning) = if let Some(objective) =
        grade_objective(&new_question, &student_answer)
    {
        (round2(objective.score), objective.reasoning)
    } else {
        grade_subjective(ai, &new_question, &student_text(&student_answer), None).await?
    };

    let mut snapshot = exam
        .grading_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .unwrap_or_else(|| json!({ "items": [] }));
    let mut items = parse_items(exam.grading_json.as_deref());
    let index = items
        .iter()
        .position(|item| item.question_id == question_id)
        .ok_or_else(|| invalid_question("题目不在该答卷的判分结果中"))?;

    let old_score = items[index].score;
    items[index] = GradingItem {
        question_id: question_id.to_string(),
        score,
        max_score: new_question.score,
        standard_answer: answer_text(&new_question.answer),
        reasoning,
        adjustments: Vec::new(),
    };

    insert_score_change(
        db,
        exam_id,
        question_id,
        old_score,
        score,
        "manual",
        "改题后重判",
    )
    .map_err(ApiError::from)?;

    snapshot["items"] = serde_json::to_value(&items).unwrap_or(Value::Null);
    snapshot["question_overrides"][question_id] = serde_json::to_value(&new_question).unwrap_or(Value::Null);
    let total = total_of(&items);
    db.with_conn(|conn| {
        repo::update_exam_grading(conn, exam_id, total, &snapshot.to_string())
    })
    .map_err(ApiError::from)?;

    let mut result = items.remove(index);
    result.adjustments =
        load_adjustments(db, exam_id, question_id).map_err(ApiError::from)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::ai::client::{Completion, CompletionRequest};
    use crate::ai::provider::BoxFuture;
    use crate::tasks::runner::EventSink;

    struct FakeProvider {
        responses: Mutex<VecDeque<Result<Completion, ApiError>>>,
        calls: Mutex<usize>,
    }

    impl FakeProvider {
        fn new(responses: Vec<Result<Completion, ApiError>>) -> Self {
            Self {
                responses: Mutex::new(responses.into()),
                calls: Mutex::new(0),
            }
        }
    }

    impl CompletionProvider for FakeProvider {
        fn complete_with<'a>(
            &'a self,
            _purpose: Purpose,
            _request: CompletionRequest,
        ) -> BoxFuture<'a, Result<Completion, ApiError>> {
            Box::pin(async move {
                *self.calls.lock().unwrap() += 1;
                self.responses
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or_else(|| {
                        Err(ApiError::with_message(ErrorCode::Internal, "无模拟响应"))
                    })
            })
        }
    }

    #[derive(Default)]
    struct RecordingSink {
        events: Mutex<Vec<(String, Value)>>,
    }

    impl EventSink for RecordingSink {
        fn emit(&self, event: &str, payload: Value) {
            self.events.lock().unwrap().push((event.to_string(), payload));
        }
    }

    fn completion(value: Value) -> Result<Completion, ApiError> {
        Ok(Completion {
            content: value.to_string(),
            model: "mock".into(),
        })
    }

    fn seed_exam(db: &Database, status: &str) -> String {
        db.with_conn(|conn| {
            repo::insert_paper(
                conn,
                &repo::PaperRow {
                    id: "p1".into(),
                    name: "物理单元卷".into(),
                    stage: "初中".into(),
                    subject: "物理".into(),
                    difficulty: "中等".into(),
                    total_score: 13,
                    duration_minutes: 60,
                    listen_max_plays: None,
                    content_json: json!({
                        "framework": [],
                        "questions": [
                            {
                                "id": "q1", "type": "single_choice", "score": 3.0,
                                "stem": "单选题", "options": ["A. 甲", "B. 乙"],
                                "answer": "A"
                            },
                            {
                                "id": "q2", "type": "short_answer", "score": 10.0,
                                "stem": "简答题", "answer": "参考答案",
                                "criteria": "按要点给分"
                            }
                        ]
                    })
                    .to_string(),
                    created_at: "2026-12-16T00:00:00Z".into(),
                    updated_at: "2026-12-16T00:00:00Z".into(),
                },
            )?;
            repo::insert_exam_record(
                conn,
                &repo::ExamRecordRow {
                    id: "e1".into(),
                    paper_id: "p1".into(),
                    status: status.into(),
                    started_at: "2026-12-16T00:00:00Z".into(),
                    deadline_at: "2026-12-16T01:00:00Z".into(),
                    submitted_at: Some("2026-12-16T00:30:00Z".into()),
                    answers_json: json!({ "q1": "A", "q2": "学生作答内容" }).to_string(),
                    listen_usage_json: "{}".into(),
                    total_score: None,
                    grading_json: None,
                },
            )
        })
        .unwrap();
        "e1".into()
    }

    #[test]
    fn grading_task_scores_objective_and_subjective() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "grading");
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-g", crate::ipc::TaskKind::Grading);
        let ai = FakeProvider::new(vec![completion(json!({
            "score": 8.0,
            "reasoning": "答出主要要点"
        }))]);

        let result = tauri::async_runtime::block_on(run_grading_task(
            &db, &ai, &progress, &exam_id,
        ))
        .unwrap();
        assert_eq!(result["status"], "graded");

        let exam = db
            .with_conn(|conn| repo::get_exam_record(conn, &exam_id))
            .unwrap()
            .unwrap();
        assert_eq!(exam.status, "graded");
        assert_eq!(exam.total_score, Some(11.0));
        let items = parse_items(exam.grading_json.as_deref());
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].score, 3.0);
        assert_eq!(items[1].score, 8.0);
        assert_eq!(items[1].reasoning, "答出主要要点");

        let events = sink.events.lock().unwrap();
        assert!(events
            .iter()
            .any(|(name, payload)| name == "grading.progress" && payload["total"] == 2));
    }

    #[test]
    fn grading_failure_turns_pending_without_zero_score() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "grading");
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-g", crate::ipc::TaskKind::Grading);
        let ai = FakeProvider::new(vec![Err(ApiError::new(ErrorCode::AiEmptyResponse))]);

        let result = tauri::async_runtime::block_on(run_grading_task(
            &db, &ai, &progress, &exam_id,
        ))
        .unwrap();
        assert_eq!(result["status"], "pending");

        let exam = db
            .with_conn(|conn| repo::get_exam_record(conn, &exam_id))
            .unwrap()
            .unwrap();
        assert_eq!(exam.status, "pending");
        assert!(exam.grading_json.is_none());
        assert!(exam.total_score.is_none(), "失败不得写入 0 分");
    }

    #[test]
    fn manual_adjust_records_history_and_updates_total() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "graded");
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-g", crate::ipc::TaskKind::Grading);
        let grading_ai = FakeProvider::new(vec![completion(json!({ "score": 8.0, "reasoning": "要点" }))]);
        tauri::async_runtime::block_on(run_grading_task(&db, &grading_ai, &progress, &exam_id)).unwrap();

        let ai = FakeProvider::new(vec![]);
        let item = tauri::async_runtime::block_on(adjust_score(
            &db,
            &ai,
            &exam_id,
            "q2",
            "manual",
            Some(9.0),
            Some("补充要点给分"),
        ))
        .unwrap();

        assert_eq!(item.score, 9.0);
        assert_eq!(item.adjustments.len(), 1);
        assert_eq!(item.adjustments[0].old_score, 8.0);
        assert_eq!(item.adjustments[0].new_score, 9.0);
        assert_eq!(item.adjustments[0].method, "manual");

        let exam = db
            .with_conn(|conn| repo::get_exam_record(conn, &exam_id))
            .unwrap()
            .unwrap();
        assert_eq!(exam.total_score, Some(12.0));
    }

    #[test]
    fn ai_regrade_requires_reason_and_calls_ai() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "graded");
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-g", crate::ipc::TaskKind::Grading);
        let grading_ai = FakeProvider::new(vec![completion(json!({ "score": 8.0, "reasoning": "要点" }))]);
        tauri::async_runtime::block_on(run_grading_task(&db, &grading_ai, &progress, &exam_id)).unwrap();

        let ai = FakeProvider::new(vec![completion(json!({ "score": 6.0, "reasoning": "重新判分说明" }))]);
        let err: ApiError = tauri::async_runtime::block_on(adjust_score(
            &db, &ai, &exam_id, "q2", "ai_regrade", None, Some("  "),
        ))
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidValue);

        let item = tauri::async_runtime::block_on(adjust_score(
            &db,
            &ai,
            &exam_id,
            "q2",
            "ai_regrade",
            None,
            Some("理由更充分应扣分"),
        ))
        .unwrap();
        assert_eq!(item.score, 6.0);
        assert_eq!(item.reasoning, "重新判分说明");
        assert_eq!(item.adjustments[0].method, "ai_regrade");
    }

    #[test]
    fn edit_question_rejudges_without_touching_paper() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "graded");
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-g", crate::ipc::TaskKind::Grading);
        let grading_ai = FakeProvider::new(vec![completion(json!({ "score": 8.0, "reasoning": "要点" }))]);
        tauri::async_runtime::block_on(run_grading_task(&db, &grading_ai, &progress, &exam_id)).unwrap();

        let before = db
            .with_conn(|conn| repo::get_paper(conn, "p1"))
            .unwrap()
            .unwrap()
            .content_json;

        let ai = FakeProvider::new(vec![]);
        let new_question = json!({
            "id": "q1", "type": "single_choice", "score": 3.0,
            "stem": "改后的题干", "options": ["A. 甲", "B. 乙"],
            "answer": "B"
        });
        // 学生原答案 A，新题为 B → 应重判为 0 分
        let item = tauri::async_runtime::block_on(edit_question(
            &db,
            &ai,
            &exam_id,
            "q1",
            new_question,
        ))
        .unwrap();
        assert_eq!(item.score, 0.0);
        assert_eq!(item.standard_answer, "B");
        assert_eq!(item.adjustments.len(), 1);
        assert_eq!(item.adjustments[0].reason, "改题后重判");

        let after = db
            .with_conn(|conn| repo::get_paper(conn, "p1"))
            .unwrap()
            .unwrap()
            .content_json;
        assert_eq!(before, after, "改题不得修改试卷内容（DEC-025）");
        assert_eq!(*ai.calls.lock().unwrap(), 0, "客观题改题不调用 AI");
    }

    #[test]
    fn status_guards_and_deferred_pending() {
        let db = Database::open_in_memory().unwrap();
        let exam_id = seed_exam(&db, "submitted");

        assert_eq!(mark_pending_deferred(&db, &exam_id).unwrap(), ExamStatus::Pending);
        let exam = db
            .with_conn(|conn| repo::get_exam_record(conn, &exam_id))
            .unwrap()
            .unwrap();
        assert_eq!(exam.status, "pending");

        // 只有待判分可重试
        begin_retry(&db, &exam_id).unwrap();
        let err: ApiError = begin_retry(&db, &exam_id).unwrap_err().into();
        assert_eq!(err.code, ErrorCode::NotPending);

        // 非已判分不能改分
        let ai = FakeProvider::new(vec![]);
        let err: ApiError = tauri::async_runtime::block_on(adjust_score(
            &db, &ai, &exam_id, "q1", "manual", Some(1.0), None,
        ))
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::NotJudged);
    }
}
