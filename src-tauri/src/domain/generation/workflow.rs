//! 出卷任务编排（AI-302 / AI-305）：框架生成、分段出题、结构校验、核验修订与保存。
//!
//! 所有模型调用经 `CompletionProvider`（MOD-07），不直接发 HTTP（DR-06）。
//! 失败与暂停状态写入 `generation_session`，支持继续 / 重来 / 放弃（BR-019、BR-003）。

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Deserialize;
use serde_json::{json, Value};

use super::paper::{PaperContent, Question};
use super::session::{
    self, SessionPartial, STATUS_GENERATING_PAPER, STATUS_PAUSED_FAILED, STATUS_PAUSED_VERIFY,
    STATUS_SAVED,
};
use super::validator::validate_paper;
use crate::ai::{prompts, CompletionProvider};
use crate::domain::settings::Purpose;
use crate::ipc::dto::{FrameworkSection, GenerationParamsView, GenerationProgressInfo, VerifyIssue};
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::time;
use crate::storage::{repositories as repo, Database};
use crate::tasks::Progress;

static PAPER_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Deserialize)]
struct FrameworkResponse {
    framework: Vec<FrameworkSection>,
}

#[derive(Debug, Deserialize)]
struct SectionResponse {
    questions: Vec<Question>,
}

#[derive(Debug, Deserialize)]
struct VerifyResponse {
    #[serde(default)]
    issues: Vec<VerifyIssue>,
}

/// 容错提取 JSON：去掉 Markdown 代码围栏，截取首个 `{` 到最后一个 `}`。
fn parse_json(content: &str) -> Option<Value> {
    let trimmed = content.trim();
    let without_fence = trimmed
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(value) = serde_json::from_str::<Value>(without_fence) {
        return Some(value);
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&trimmed[start..=end]).ok()
}

fn record_progress(
    db: &Database,
    row: &mut repo::GenerationSessionRow,
    partial: &mut SessionPartial,
    progress: &Progress,
    stage: &str,
    round: Option<u32>,
    message: &str,
) -> Result<(), AppError> {
    partial.progress = Some(GenerationProgressInfo {
        stage: stage.to_string(),
        round,
        message: message.to_string(),
    });
    row.partial_json = Some(partial.to_json());
    session::save_row(db, row)?;
    progress.progress(stage, round, message);
    Ok(())
}

fn mark_paused_failed(
    db: &Database,
    row: &mut repo::GenerationSessionRow,
    partial: &mut SessionPartial,
    progress: &Progress,
    stage: &str,
    message: &str,
) -> Result<(), AppError> {
    row.status = STATUS_PAUSED_FAILED.to_string();
    partial.error_message = Some(message.to_string());
    partial.progress = Some(GenerationProgressInfo {
        stage: "failed".to_string(),
        round: None,
        message: message.to_string(),
    });
    row.partial_json = Some(partial.to_json());
    session::save_row(db, row)?;
    progress.progress(stage, None, message);
    Ok(())
}

fn paused_payload(session_id: &str, status: &str) -> Value {
    json!({ "session_id": session_id, "status": status, "paper_id": null })
}

/// 框架生成任务（AI-302）：产出框架并停在待确认状态，不进入出题（BR-002）。
pub async fn run_framework_task(
    db: &Database,
    ai: &dyn CompletionProvider,
    progress: &Progress,
    session_id: &str,
) -> Result<Value, ApiError> {
    let mut row = session::load_row(db, session_id)?;
    let params = session::parse_params(&row.params_json)?;
    let mut partial = SessionPartial::from_row(&row);
    partial.phase = "framework".to_string();
    partial.error_message = None;
    partial.verify_issues.clear();

    let params_desc = serde_json::to_string(&params).unwrap_or_default();
    let mut framework: Option<Vec<FrameworkSection>> = None;
    let mut last_error = String::new();

    for attempt in 0..2 {
        let message = if attempt == 0 {
            "正在生成试卷框架".to_string()
        } else {
            "框架格式异常，正在重试".to_string()
        };
        record_progress(db, &mut row, &mut partial, progress, "framework", None, &message)?;

        let request = prompts::framework_request(&params_desc);
        match ai.complete_with(Purpose::Generation, request).await {
            Ok(completion) => match parse_json(&completion.content)
                .and_then(|value| serde_json::from_value::<FrameworkResponse>(value).ok())
            {
                Some(response) => {
                    let errors = session::validate_framework(&response.framework, params.total_score);
                    if errors.is_empty() {
                        framework = Some(response.framework);
                        break;
                    }
                    last_error = errors.join("；");
                }
                None => {
                    last_error = format!(
                        "框架输出不是合法 JSON 或缺少 framework 字段（片段：{}）",
                        crate::ai::summarize(&completion.content)
                    );
                }
            },
            Err(err) => {
                last_error = err.message;
            }
        }
    }

    match framework {
        Some(framework) => {
            row.status = session::STATUS_FRAMEWORK_READY.to_string();
            row.framework_json = Some(serde_json::to_string(&framework).unwrap_or_default());
            partial.progress = Some(GenerationProgressInfo {
                stage: "framework".to_string(),
                round: None,
                message: "框架已生成，等待确认".to_string(),
            });
            row.partial_json = Some(partial.to_json());
            session::save_row(db, &row)?;
            progress.progress("framework", None, "框架已生成，等待确认");
            Ok(json!({
                "session_id": session_id,
                "status": session::STATUS_FRAMEWORK_READY,
                "paper_id": null
            }))
        }
        None => {
            let message = format!("框架生成失败：{last_error}");
            mark_paused_failed(db, &mut row, &mut partial, progress, "framework", &message)?;
            Ok(paused_payload(session_id, STATUS_PAUSED_FAILED))
        }
    }
}

/// 校验单个分段：题量、题型、每题分值需与框架一致，并复用结构校验器。
fn validate_section(section: &FrameworkSection, questions: &[Question]) -> Vec<String> {
    let mut errors = Vec::new();

    if questions.len() != section.count as usize {
        errors.push(format!(
            "题量不符：要求 {} 题，实际 {} 题",
            section.count,
            questions.len()
        ));
    }
    if !errors.is_empty() {
        return errors;
    }

    for (index, question) in questions.iter().enumerate() {
        if question.question_type != section.question_type {
            errors.push(format!(
                "第 {} 题题型不符：要求 {}，实际 {}",
                index + 1,
                section.question_type.as_str(),
                question.question_type.as_str()
            ));
        }
        if (question.score - section.score_per_question).abs() > 1e-6 {
            errors.push(format!(
                "第 {} 题分值为 {}，与框架要求的每题 {} 分不一致",
                index + 1,
                question.score,
                section.score_per_question
            ));
        }
    }
    if !errors.is_empty() {
        return errors;
    }

    let content = PaperContent {
        framework: vec![section.clone()],
        questions: questions.to_vec(),
    };
    let section_total = section.count as f64 * section.score_per_question;
    validate_paper(&content, section_total)
        .into_iter()
        .map(|issue| format!("{}：{}", issue.path, issue.message))
        .collect()
}

fn parse_section(content: &str) -> Result<Vec<Question>, String> {
    let value = parse_json(content).ok_or_else(|| "章节输出不是合法 JSON".to_string())?;
    let response: SectionResponse =
        serde_json::from_value(value).map_err(|e| format!("题目结构不符合约定：{e}"))?;
    if response.questions.is_empty() {
        return Err("章节未返回任何题目".to_string());
    }
    Ok(response.questions)
}

fn parse_issues(content: &str) -> Result<Vec<VerifyIssue>, String> {
    let value = parse_json(content).ok_or_else(|| "核验输出不是合法 JSON".to_string())?;
    let response: VerifyResponse =
        serde_json::from_value(value).map_err(|e| format!("核验结果结构不符合约定：{e}"))?;
    Ok(response.issues)
}

/// 根据核验问题的 question_id 定位受影响的分段；无法定位时返回全部。
fn affected_sections(framework: &[FrameworkSection], issues: &[VerifyIssue]) -> Vec<usize> {
    let mut affected = BTreeSet::new();
    let counts: Vec<usize> = framework.iter().map(|section| section.count as usize).collect();

    for issue in issues {
        let digits: String = issue
            .question_id
            .chars()
            .filter(|ch| ch.is_ascii_digit())
            .collect();
        let Ok(number) = digits.parse::<usize>() else {
            return (0..framework.len()).collect();
        };
        if number == 0 {
            return (0..framework.len()).collect();
        }
        let question_index = number - 1;
        let mut offset = 0;
        let mut found = false;
        for (section_index, count) in counts.iter().enumerate() {
            if question_index < offset + count {
                affected.insert(section_index);
                found = true;
                break;
            }
            offset += count;
        }
        if !found {
            return (0..framework.len()).collect();
        }
    }

    if affected.is_empty() {
        (0..framework.len()).collect()
    } else {
        affected.into_iter().collect()
    }
}

fn save_paper(
    db: &Database,
    params: &GenerationParamsView,
    paper: &PaperContent,
    now: i64,
) -> Result<String, AppError> {
    let seq = PAPER_SEQ.fetch_add(1, Ordering::Relaxed);
    let id = format!("paper-{now}-{seq}");
    let iso = time::to_iso(now);
    let row = repo::PaperRow {
        id: id.clone(),
        name: format!("{}{}试卷", params.stage, params.subject),
        stage: params.stage.clone(),
        subject: params.subject.clone(),
        difficulty: params.difficulty.clone(),
        total_score: params.total_score.round() as i64,
        duration_minutes: params.duration_minutes as i64,
        listen_max_plays: params.listen_max_plays.map(|plays| plays as i64),
        content_json: serde_json::to_string(paper).unwrap_or_else(|_| "{}".to_string()),
        created_at: iso.clone(),
        updated_at: iso,
    };
    db.with_conn(|conn| repo::insert_paper(conn, &row))?;
    Ok(id)
}

fn fail_paper(
    db: &Database,
    row: &mut repo::GenerationSessionRow,
    partial: &mut SessionPartial,
    progress: &Progress,
    paper: &PaperContent,
    stage: &str,
    message: String,
) -> Result<Value, ApiError> {
    partial.current_paper = Some(paper.clone());
    mark_paused_failed(db, row, partial, progress, stage, &message)?;
    Ok(paused_payload(&row.id, STATUS_PAUSED_FAILED))
}

/// 试卷生成任务（AI-305）：分段出题 → 整卷校验 → 核验修订（≤3 轮）→ 保存（FR-008）。
pub async fn run_paper_task(
    db: &Database,
    ai: &dyn CompletionProvider,
    progress: &Progress,
    session_id: &str,
) -> Result<Value, ApiError> {
    let mut row = session::load_row(db, session_id)?;
    let params = session::parse_params(&row.params_json)?;
    let framework = session::parse_framework(&row).ok_or_else(|| {
        ApiError::with_message(ErrorCode::InvalidState, "尚未生成受确认的框架")
    })?;
    let mut partial = SessionPartial::from_row(&row);
    partial.phase = "paper".to_string();
    partial.error_message = None;

    if partial.current_paper.is_none() {
        partial.current_paper = Some(PaperContent {
            framework: framework.clone(),
            questions: Vec::new(),
        });
        partial.completed_sections = 0;
        partial.verify_round = 0;
        partial.verify_issues.clear();
    }

    let params_desc = serde_json::to_string(&params).unwrap_or_default();
    let framework_json = serde_json::to_string(&framework).unwrap_or_default();
    let mut paper = partial
        .current_paper
        .clone()
        .unwrap_or_else(|| PaperContent {
            framework: framework.clone(),
            questions: Vec::new(),
        });

    // ---- 1) 分段出题 ----
    for index in partial.completed_sections..framework.len() {
        let section = &framework[index];
        let section_json = serde_json::to_string(section).unwrap_or_default();
        let mut generated: Option<Vec<Question>> = None;
        let mut last_error = String::new();

        for attempt in 0..2 {
            let message = if attempt == 0 {
                format!("生成第 {} 大题：{}", index + 1, section.section)
            } else {
                format!("第 {} 大题格式异常，正在重试", index + 1)
            };
            record_progress(db, &mut row, &mut partial, progress, "section", None, &message)?;

            match ai
                .complete_with(
                    Purpose::Generation,
                    prompts::section_request(&params_desc, &framework_json, &section_json),
                )
                .await
            {
                Ok(completion) => match parse_section(&completion.content) {
                    Ok(mut questions) => {
                        let errors = validate_section(section, &questions);
                        if errors.is_empty() {
                            let offset = paper.questions.len();
                            for (i, question) in questions.iter_mut().enumerate() {
                                question.id = format!("q{}", offset + i + 1);
                            }
                            generated = Some(questions);
                            break;
                        }
                        last_error = errors.join("；");
                    }
                    Err(message) => last_error = message,
                },
                Err(err) => last_error = err.message,
            }
        }

        match generated {
            Some(questions) => {
                paper.questions.extend(questions);
                partial.completed_sections = index + 1;
                partial.current_paper = Some(paper.clone());
                row.partial_json = Some(partial.to_json());
                session::save_row(db, &row)?;
            }
            None => {
                let message = format!("第 {} 大题生成失败：{}", index + 1, last_error);
                return fail_paper(db, &mut row, &mut partial, progress, &paper, "section", message);
            }
        }
    }

    // ---- 2) 整卷结构校验 ----
    let structure_issues = validate_paper(&paper, params.total_score);
    if !structure_issues.is_empty() {
        let message = format!(
            "试卷结构校验未通过：{}",
            structure_issues
                .iter()
                .map(|issue| issue.message.clone())
                .collect::<Vec<_>>()
                .join("；")
        );
        return fail_paper(db, &mut row, &mut partial, progress, &paper, "verify", message);
    }

    // ---- 3) 核验与修订循环（BR-003，最多 3 轮） ----
    let mut round = partial.verify_round;
    let mut final_paper = paper;
    let mut verified = false;

    loop {
        if round >= 3 {
            break;
        }
        round += 1;
        partial.verify_round = round;
        record_progress(
            db,
            &mut row,
            &mut partial,
            progress,
            "verify",
            Some(round),
            &format!("核验第 {round} 轮"),
        )?;

        let paper_json = serde_json::to_string(&final_paper).unwrap_or_default();
        let completion = match ai
            .complete_with(Purpose::Generation, prompts::verify_request(&params_desc, &paper_json))
            .await
        {
            Ok(completion) => completion,
            Err(err) => {
                return fail_paper(
                    db,
                    &mut row,
                    &mut partial,
                    progress,
                    &final_paper,
                    "verify",
                    format!("核验调用失败：{}", err.message),
                );
            }
        };

        let issues = match parse_issues(&completion.content) {
            Ok(issues) => issues,
            Err(message) => {
                return fail_paper(
                    db,
                    &mut row,
                    &mut partial,
                    progress,
                    &final_paper,
                    "verify",
                    format!("核验结果无法解析：{message}"),
                );
            }
        };

        partial.verify_issues = issues.clone();
        if issues.is_empty() {
            verified = true;
            break;
        }

        if round >= 3 {
            break;
        }

        record_progress(
            db,
            &mut row,
            &mut partial,
            progress,
            "verify",
            Some(round),
            &format!("核验发现 {} 处问题，正在修订", issues.len()),
        )?;

        // 仅重生成受影响的章节
        let issues_json = serde_json::to_string(&issues).unwrap_or_default();
        let targets = affected_sections(&framework, &issues);
        for section_index in targets {
            let section = &framework[section_index];
            let section_json = serde_json::to_string(section).unwrap_or_default();
            let completion = match ai
                .complete_with(
                    Purpose::Generation,
                    prompts::revise_section_request(
                        &params_desc,
                        &framework_json,
                        &section_json,
                        &issues_json,
                    ),
                )
                .await
            {
                Ok(completion) => completion,
                Err(err) => {
                    return fail_paper(
                        db,
                        &mut row,
                        &mut partial,
                        progress,
                        &final_paper,
                        "verify",
                        format!("修订调用失败：{}", err.message),
                    );
                }
            };

            let mut questions = match parse_section(&completion.content) {
                Ok(questions) => questions,
                Err(message) => {
                    return fail_paper(
                        db,
                        &mut row,
                        &mut partial,
                        progress,
                        &final_paper,
                        "verify",
                        format!("修订结果无法解析：{message}"),
                    );
                }
            };

            let errors = validate_section(section, &questions);
            if !errors.is_empty() {
                return fail_paper(
                    db,
                    &mut row,
                    &mut partial,
                    progress,
                    &final_paper,
                    "verify",
                    format!("修订结果不符合框架：{}", errors.join("；")),
                );
            }

            let offset: usize = framework[..section_index]
                .iter()
                .map(|item| item.count as usize)
                .sum();
            for (i, question) in questions.iter_mut().enumerate() {
                question.id = format!("q{}", offset + i + 1);
            }
            let count = section.count as usize;
            if offset + count <= final_paper.questions.len() {
                final_paper.questions.splice(offset..offset + count, questions);
            }

            partial.current_paper = Some(final_paper.clone());
            row.partial_json = Some(partial.to_json());
            session::save_row(db, &row)?;
        }
    }

    if !verified {
        row.status = STATUS_PAUSED_VERIFY.to_string();
        partial.current_paper = Some(final_paper);
        partial.progress = Some(GenerationProgressInfo {
            stage: "verify".to_string(),
            round: Some(round),
            message: "核验 3 轮仍未达标，等待用户选择".to_string(),
        });
        row.partial_json = Some(partial.to_json());
        session::save_row(db, &row)?;
        progress.progress("verify", Some(round), "核验 3 轮仍未达标，等待用户选择");
        return Ok(paused_payload(session_id, STATUS_PAUSED_VERIFY));
    }

    // ---- 4) 保存试卷（FR-008）----
    let paper_id = save_paper(db, &params, &final_paper, time::now_unix())?;
    row.status = STATUS_SAVED.to_string();
    row.paper_id = Some(paper_id.clone());
    partial.current_paper = Some(final_paper);
    partial.progress = Some(GenerationProgressInfo {
        stage: "saved".to_string(),
        round: None,
        message: "试卷已保存".to_string(),
    });
    row.partial_json = Some(partial.to_json());
    session::save_row(db, &row)?;
    progress.progress("saved", None, "试卷已保存");

    Ok(json!({ "session_id": session_id, "paper_id": paper_id, "status": STATUS_SAVED }))
}

/// 接受当前结果（BR-003 三选之一）：把暂停中的试卷直接保存。
pub fn accept_current_paper(db: &Database, session_id: &str) -> Result<String, ApiError> {
    let mut row = session::load_row(db, session_id)?;
    if row.status != STATUS_PAUSED_VERIFY {
        return Err(ApiError::from(AppError::Api(ApiError::with_message(
            ErrorCode::InvalidState,
            "当前会话不在核验暂停状态",
        ))));
    }
    let params = session::parse_params(&row.params_json)?;
    let mut partial = SessionPartial::from_row(&row);
    let paper = partial.current_paper.clone().ok_or_else(|| {
        ApiError::with_message(ErrorCode::InvalidState, "没有可保存的试卷内容")
    })?;

    let paper_id = save_paper(db, &params, &paper, time::now_unix())?;
    row.status = STATUS_SAVED.to_string();
    row.paper_id = Some(paper_id.clone());
    partial.progress = Some(GenerationProgressInfo {
        stage: "saved".to_string(),
        round: None,
        message: "已接受当前结果并保存试卷".to_string(),
    });
    row.partial_json = Some(partial.to_json());
    session::save_row(db, &row)?;
    Ok(paper_id)
}

/// 框架确认后重置为全新的出题任务（保留框架，清空分段进度）。
pub fn reset_for_paper(row: &mut repo::GenerationSessionRow) {
    let partial = SessionPartial {
        phase: "paper".to_string(),
        ..SessionPartial::default()
    };
    row.status = STATUS_GENERATING_PAPER.to_string();
    row.partial_json = Some(partial.to_json());
}

/// 继续修订时重置轮次计数，允许再次自动修订（用户主动选择）。
pub fn reset_verify_round(row: &mut repo::GenerationSessionRow) {
    let mut partial = SessionPartial::from_row(row);
    partial.verify_round = 0;
    row.status = STATUS_GENERATING_PAPER.to_string();
    row.partial_json = Some(partial.to_json());
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use serde_json::json;

    use super::*;
    use crate::ai::client::{Completion, CompletionRequest};
    use crate::ai::provider::BoxFuture;
    use crate::ipc::dto::GenerationStartInput;
    use crate::tasks::runner::EventSink;

    #[derive(Default)]
    struct RecordingSink {
        events: Mutex<Vec<(String, Value)>>,
    }

    impl EventSink for RecordingSink {
        fn emit(&self, event: &str, payload: Value) {
            self.events.lock().unwrap().push((event.to_string(), payload));
        }
    }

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
                    .unwrap_or_else(|| Err(ApiError::with_message(ErrorCode::Internal, "无模拟响应")))
            })
        }
    }

    fn completion(content: Value) -> Result<Completion, ApiError> {
        Ok(Completion {
            content: content.to_string(),
            model: "mock".into(),
        })
    }

    fn framework_json() -> Value {
        json!({
            "framework": [
                { "section": "一、单选题", "type": "single_choice", "count": 2, "score_per_question": 5.0 }
            ]
        })
    }

    fn section_json(prefix: &str) -> Value {
        json!({
            "questions": [
                {
                    "id": "a1", "type": "single_choice", "score": 5.0,
                    "stem": format!("{prefix} 第一题"), "options": ["A. 甲", "B. 乙"],
                    "answer": "A"
                },
                {
                    "id": "a2", "type": "single_choice", "score": 5.0,
                    "stem": format!("{prefix} 第二题"), "options": ["A. 甲", "B. 乙"],
                    "answer": "B"
                }
            ]
        })
    }

    fn params_input() -> GenerationStartInput {
        GenerationStartInput {
            stage: Some("初中".into()),
            subject: Some("物理".into()),
            total_score: Some(10.0),
            duration_minutes: Some(30),
            difficulty: Some("中等".into()),
            sections: Some(vec![crate::ipc::dto::SectionSpec {
                question_type: "single_choice".into(),
                count: 2,
                score_per_question: 5.0,
            }]),
            has_listening: None,
            listen_max_plays: None,
        }
    }

    fn seed_session(db: &Database, status: &str, with_framework: bool) -> String {
        let params = session::normalize_generation_input(&params_input()).unwrap();
        let id = session::create_session(db, &params, 1_797_379_200).unwrap();
        let mut row = session::load_row(db, &id).unwrap();
        row.status = status.to_string();
        if with_framework {
            let framework: Vec<FrameworkSection> = serde_json::from_value(
                framework_json().get("framework").unwrap().clone(),
            )
            .unwrap();
            row.framework_json = Some(serde_json::to_string(&framework).unwrap());
        }
        session::save_row(db, &row).unwrap();
        id
    }

    #[test]
    fn framework_task_stores_framework_and_waits_for_confirm() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_GENERATING_FRAMEWORK, false);
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-f", crate::ipc::TaskKind::Generation);
        let ai = FakeProvider::new(vec![completion(framework_json())]);

        let result = tauri::async_runtime::block_on(run_framework_task(
            &db, &ai, &progress, &session_id,
        ))
        .expect("框架任务应成功");

        assert_eq!(result["status"], session::STATUS_FRAMEWORK_READY);
        let view = session::view(&db, &session_id).unwrap();
        assert_eq!(view.status, session::STATUS_FRAMEWORK_READY);
        assert_eq!(view.framework.as_ref().unwrap().len(), 1);
        assert!(view.paper_id.is_none(), "框架阶段不得产生试卷（BR-002）");
        let events = sink.events.lock().unwrap();
        assert!(events
            .iter()
            .any(|(name, _)| name == "generation.progress"));
    }

    #[test]
    fn framework_task_retries_once_and_pauses_on_failure() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_GENERATING_FRAMEWORK, false);
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-f", crate::ipc::TaskKind::Generation);
        // 两次都返回非法框架（分值合计不符）
        let bad = json!({ "framework": [ { "section": "一", "type": "single_choice", "count": 1, "score_per_question": 5.0 } ] });
        let ai = FakeProvider::new(vec![completion(bad.clone()), completion(bad)]);

        let result = tauri::async_runtime::block_on(run_framework_task(
            &db, &ai, &progress, &session_id,
        ))
        .expect("失败应转为暂停而非崩溃");

        assert_eq!(result["status"], session::STATUS_PAUSED_FAILED);
        assert_eq!(*ai.calls.lock().unwrap(), 2, "应自动重试一次");
        let view = session::view(&db, &session_id).unwrap();
        assert_eq!(view.status, session::STATUS_PAUSED_FAILED);
        assert!(view.error_message.unwrap().contains("不一致"));
    }

    #[test]
    fn paper_task_generates_saves_and_publishes_ids() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_GENERATING_PAPER, true);
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-p", crate::ipc::TaskKind::Generation);
        let ai = FakeProvider::new(vec![
            completion(section_json("正常")),
            completion(json!({ "issues": [] })),
        ]);

        let result = tauri::async_runtime::block_on(run_paper_task(
            &db, &ai, &progress, &session_id,
        ))
        .expect("出题任务应成功");

        assert_eq!(result["status"], session::STATUS_SAVED);
        let paper_id = result["paper_id"].as_str().unwrap();
        let view = session::view(&db, &session_id).unwrap();
        assert_eq!(view.status, session::STATUS_SAVED);
        assert_eq!(view.paper_id.as_deref(), Some(paper_id));

        let paper = db
            .with_conn(|conn| repo::get_paper(conn, paper_id))
            .unwrap()
            .unwrap();
        let content: PaperContent = serde_json::from_str(&paper.content_json).unwrap();
        assert_eq!(content.questions.len(), 2);
        assert_eq!(content.questions[0].id, "q1");
        assert_eq!(content.questions[1].id, "q2");
        assert_eq!(paper.total_score, 10);
    }

    #[test]
    fn section_retries_once_when_structure_invalid() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_GENERATING_PAPER, true);
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-p", crate::ipc::TaskKind::Generation);
        // 第一次返回题量不足，第二次正确
        let bad = json!({ "questions": [ section_json("坏").get("questions").unwrap().as_array().unwrap()[0] ] });
        let ai = FakeProvider::new(vec![
            completion(bad),
            completion(section_json("重试后")),
            completion(json!({ "issues": [] })),
        ]);

        let result = tauri::async_runtime::block_on(run_paper_task(
            &db, &ai, &progress, &session_id,
        ))
        .expect("重试后应成功");
        assert_eq!(result["status"], session::STATUS_SAVED);
        assert_eq!(*ai.calls.lock().unwrap(), 3);
    }

    #[test]
    fn verify_three_rounds_pauses_with_issues() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_GENERATING_PAPER, true);
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-p", crate::ipc::TaskKind::Generation);
        let issue = json!({
            "issues": [{ "question_id": "q1", "issue_type": "knowledge_error", "description": "答案有误" }]
        });
        let ai = FakeProvider::new(vec![
            completion(section_json("初始")),
            completion(issue.clone()),                   // 核验第 1 轮
            completion(section_json("修订1")),           // 修订章节
            completion(issue.clone()),                   // 核验第 2 轮
            completion(section_json("修订2")),           // 修订章节
            completion(issue),                           // 核验第 3 轮 → 暂停
        ]);

        let result = tauri::async_runtime::block_on(run_paper_task(
            &db, &ai, &progress, &session_id,
        ))
        .expect("应进入核验暂停");

        assert_eq!(result["status"], session::STATUS_PAUSED_VERIFY);
        let view = session::view(&db, &session_id).unwrap();
        assert_eq!(view.status, session::STATUS_PAUSED_VERIFY);
        assert_eq!(view.verify_issues.len(), 1);
        assert!(view.paper_id.is_none(), "未通过前不得保存试卷");
    }

    #[test]
    fn accept_current_paper_saves_paused_paper() {
        let db = Database::open_in_memory().unwrap();
        let session_id = seed_session(&db, session::STATUS_PAUSED_VERIFY, true);
        // 手工写入暂停态内容
        let mut row = session::load_row(&db, &session_id).unwrap();
        let framework: Vec<FrameworkSection> =
            serde_json::from_value(framework_json().get("framework").unwrap().clone()).unwrap();
        let questions: Vec<Question> =
            serde_json::from_value(section_json("暂停").get("questions").unwrap().clone()).unwrap();
        let mut partial = SessionPartial::from_row(&row);
        partial.current_paper = Some(PaperContent {
            framework,
            questions,
        });
        partial.verify_issues = vec![VerifyIssue {
            question_id: "q1".into(),
            issue_type: "knowledge_error".into(),
            description: "问题".into(),
        }];
        row.partial_json = Some(partial.to_json());
        session::save_row(&db, &row).unwrap();

        let paper_id = accept_current_paper(&db, &session_id).unwrap();
        let view = session::view(&db, &session_id).unwrap();
        assert_eq!(view.status, session::STATUS_SAVED);
        assert_eq!(view.paper_id.as_deref(), Some(paper_id.as_str()));
    }

    #[test]
    fn affected_sections_locates_by_question_number() {
        let framework: Vec<FrameworkSection> = serde_json::from_value(json!([
            { "section": "一", "type": "single_choice", "count": 2, "score_per_question": 5.0 },
            { "section": "二", "type": "short_answer", "count": 1, "score_per_question": 10.0 }
        ]))
        .unwrap();

        let issue = |id: &str| VerifyIssue {
            question_id: id.into(),
            issue_type: "knowledge_error".into(),
            description: String::new(),
        };
        assert_eq!(affected_sections(&framework, &[issue("q1")]), vec![0]);
        assert_eq!(affected_sections(&framework, &[issue("q3")]), vec![1]);
        assert_eq!(
            affected_sections(&framework, &[issue("q1"), issue("q3")]),
            vec![0, 1]
        );
        assert_eq!(
            affected_sections(&framework, &[issue("unknown")]),
            vec![0, 1],
            "无法定位时修订全部分段"
        );
    }
}
