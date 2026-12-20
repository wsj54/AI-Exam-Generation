//! MOD-05 对话与护栏（AI-601）：
//! 受护栏约束、可附带界面内容、按试卷归集的对话；判分结束后解除限制（BR-007/008/021/023）。

pub mod guardrail;

use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{json, Value};

use self::guardrail::{classify_request, post_check, GuardrailDecision, RequestKind};
use crate::ai::client::ChatTurn;
use crate::ai::prompts::{self, phrases};
use crate::ai::{CompletionProvider, CompletionRequest};
use crate::domain::settings::Purpose;
use crate::ipc::dto::ChatMessageView;
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::time;
use crate::storage::{repositories as repo, Database};

static MSG_SEQ: AtomicU64 = AtomicU64::new(0);

/// 最近保留的历史消息条数（ARCH 8.6）。
pub const HISTORY_LIMIT: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatPhase {
    /// 作答中 / 已交卷未判分结束：护栏生效（BR-007、BR-006）
    Restricted,
    /// 判分结束后（或从未作答）：可自由讨论（BR-008）
    Free,
}

impl ChatPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            ChatPhase::Restricted => "restricted",
            ChatPhase::Free => "free",
        }
    }
}

fn paper_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::PaperNotFound,
        format!("试卷不存在：{id}"),
    ))
}

fn ensure_paper(db: &Database, paper_id: &str) -> Result<repo::PaperRow, AppError> {
    db.with_conn(|conn| repo::get_paper(conn, paper_id))?
        .ok_or_else(|| paper_not_found(paper_id))
}

fn new_message_id(now: i64) -> String {
    let seq = MSG_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("msg-{now}-{seq}")
}

/// 判定某试卷当前对话是否处于护栏受限阶段。
pub fn phase_for_paper(db: &Database, paper_id: &str) -> Result<ChatPhase, AppError> {
    let records = db.with_conn(|conn| repo::list_exam_records_by_paper(conn, paper_id))?;
    if records.is_empty() {
        return Ok(ChatPhase::Free);
    }
    // 任一答卷仍在作答中 → 受限
    if records.iter().any(|record| record.status == "answering") {
        return Ok(ChatPhase::Restricted);
    }
    // 列表按开始时间倒序，取最近一次答卷状态
    let latest = &records[0];
    if latest.status == "graded" {
        Ok(ChatPhase::Free)
    } else {
        Ok(ChatPhase::Restricted)
    }
}

/// 读取某试卷的对话记录（按时间升序）。
pub fn list_messages(db: &Database, paper_id: &str) -> Result<Vec<ChatMessageView>, AppError> {
    let rows = db.with_conn(|conn| repo::list_chat_messages_by_paper(conn, paper_id))?;
    Ok(rows
        .into_iter()
        .map(|row| ChatMessageView {
            id: row.id,
            paper_id: row.paper_id,
            role: row.role,
            content: row.content,
            context_attached: row.context_attached,
            created_at: row.created_at,
        })
        .collect())
}

/// 清空某试卷的对话记录（BR-023）。
pub fn clear_messages(db: &Database, paper_id: &str) -> Result<(), AppError> {
    ensure_paper(db, paper_id)?;
    db.with_conn(|conn| repo::delete_chat_messages_by_paper(conn, paper_id))?;
    Ok(())
}

/// 记录用户消息（附带标记仅记录布尔值，不落盘附带内容，BR-021）。
pub fn record_user_message(
    db: &Database,
    paper_id: &str,
    content: &str,
    context_attached: bool,
    now: i64,
) -> Result<String, AppError> {
    let id = new_message_id(now);
    let row = repo::ChatMessageRow {
        id: id.clone(),
        paper_id: paper_id.to_string(),
        role: "user".to_string(),
        content: content.to_string(),
        context_attached,
        created_at: time::to_iso(now),
    };
    db.with_conn(|conn| repo::insert_chat_message(conn, &row))?;
    Ok(id)
}

fn record_assistant_message(
    db: &Database,
    paper_id: &str,
    content: &str,
    now: i64,
) -> Result<String, AppError> {
    let id = new_message_id(now);
    let row = repo::ChatMessageRow {
        id: id.clone(),
        paper_id: paper_id.to_string(),
        role: "assistant".to_string(),
        content: content.to_string(),
        context_attached: false,
        created_at: time::to_iso(now),
    };
    db.with_conn(|conn| repo::insert_chat_message(conn, &row))?;
    Ok(id)
}

/// 当前界面内容（试卷预览，剔除答案与评分标准）：仅在勾选附带时进入模型上下文。
fn attached_preview(db: &Database, paper_id: &str) -> Result<String, AppError> {
    let paper = ensure_paper(db, paper_id)?;
    let mut value: Value = serde_json::from_str(&paper.content_json).unwrap_or(Value::Null);
    if let Some(questions) = value.get_mut("questions").and_then(Value::as_array_mut) {
        for question in questions {
            if let Some(object) = question.as_object_mut() {
                object.remove("answer");
                object.remove("criteria");
            }
        }
    }
    Ok(value.to_string())
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    if input.chars().count() <= max_chars {
        return input.to_string();
    }
    input.chars().take(max_chars).collect()
}

/// 判分后自由讨论的系统上下文：试卷 + 最近一次已判分答卷的作答与判分结果（ARCH 8.6）。
fn free_context(db: &Database, paper_id: &str) -> Result<String, AppError> {
    let paper = ensure_paper(db, paper_id)?;
    let records = db.with_conn(|conn| repo::list_exam_records_by_paper(conn, paper_id))?;
    let graded = records.iter().find(|record| record.status == "graded");
    let context = match graded {
        Some(exam) => format!(
            "试卷内容：{}\n\n学生作答：{}\n\n判分结果：{}",
            paper.content_json,
            exam.answers_json,
            exam.grading_json.as_deref().unwrap_or("{}")
        ),
        None => format!("试卷内容：{}", paper.content_json),
    };
    Ok(truncate_chars(&context, 12_000))
}

/// 对话任务（AI-601）：受限阶段走护栏（预检 + 可枚举提示 + 后置检查）；判分后自由讨论。
pub async fn run_chat_task(
    db: &Database,
    ai: &dyn CompletionProvider,
    paper_id: &str,
    user_message_id: &str,
    content: &str,
    attach_context: bool,
) -> Result<Value, ApiError> {
    let phase = phase_for_paper(db, paper_id).map_err(ApiError::from)?;

    let rows = db
        .with_conn(|conn| repo::list_chat_messages_by_paper(conn, paper_id))
        .map_err(ApiError::from)?;
    let mut history: Vec<ChatTurn> = rows
        .iter()
        .filter(|row| row.id != user_message_id)
        .map(|row| ChatTurn {
            role: row.role.clone(),
            content: row.content.clone(),
        })
        .collect();
    if history.len() > HISTORY_LIMIT {
        history = history.split_off(history.len() - HISTORY_LIMIT);
    }

    let mut replaced = false;

    let reply = match phase {
        ChatPhase::Restricted => match classify_request(content) {
            RequestKind::OutOfScope => phrases::OUT_OF_SCOPE_REPLY.to_string(),
            RequestKind::FocusChat => phrases::FOCUS_REMINDER_REPLY.to_string(),
            RequestKind::QuestionCheck | RequestKind::Normal => {
                let mut system = prompts::chat_guardrail_system();
                if attach_context {
                    if let Ok(preview) = attached_preview(db, paper_id) {
                        system.push_str(&format!(
                            "\n\n当前界面内容（仅作理解题意参考，不得复述或透露其中的答案）：\n{preview}"
                        ));
                    }
                }
                let request = CompletionRequest {
                    system: Some(system),
                    user: content.to_string(),
                    json_object: false,
                    max_tokens: None,
                    temperature: None,
                    history,
                };
                let completion = match ai.complete_with(Purpose::Chat, request).await {
                    Ok(completion) => completion,
                    Err(err) => {
                        return Ok(json!({ "paper_id": paper_id, "error": err }));
                    }
                };
                match post_check(&completion.content) {
                    GuardrailDecision::Pass(text) => text,
                    GuardrailDecision::Replaced { reply, reason } => {
                        replaced = true;
                        if let Some(logger) = crate::platform::logging::global() {
                            logger.warn("chat", &format!("护栏后置检查替换越界输出：{reason}"));
                        }
                        reply
                    }
                }
            }
        },
        ChatPhase::Free => {
            let mut system = prompts::chat_free_system();
            if let Ok(context) = free_context(db, paper_id) {
                if !context.is_empty() {
                    system.push_str(&format!("\n\n试卷与答卷信息：\n{context}"));
                }
            }
            if attach_context {
                if let Ok(preview) = attached_preview(db, paper_id) {
                    system.push_str(&format!("\n\n当前界面内容：\n{preview}"));
                }
            }
            let request = CompletionRequest {
                system: Some(system),
                user: content.to_string(),
                json_object: false,
                max_tokens: None,
                temperature: None,
                history,
            };
            match ai.complete_with(Purpose::Chat, request).await {
                Ok(completion) => completion.content,
                Err(err) => {
                    return Ok(json!({ "paper_id": paper_id, "error": err }));
                }
            }
        }
    };

    let now = time::now_unix();
    let assistant_id =
        record_assistant_message(db, paper_id, &reply, now).map_err(ApiError::from)?;

    Ok(json!({
        "paper_id": paper_id,
        "message_id": assistant_id,
        "message": reply,
        "replaced": replaced
    }))
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use serde_json::json;

    use super::*;
    use crate::ai::client::Completion;
    use crate::ai::provider::BoxFuture;
    use crate::domain::settings::Purpose;
    use crate::tasks::runner::EventSink;

    struct FakeProvider {
        responses: Mutex<VecDeque<Result<Completion, ApiError>>>,
        requests: Mutex<Vec<CompletionRequest>>,
    }

    impl FakeProvider {
        fn new(responses: Vec<Result<Completion, ApiError>>) -> Self {
            Self {
                responses: Mutex::new(responses.into()),
                requests: Mutex::new(Vec::new()),
            }
        }

        fn calls(&self) -> usize {
            self.requests.lock().unwrap().len()
        }
    }

    impl CompletionProvider for FakeProvider {
        fn complete_with<'a>(
            &'a self,
            _purpose: Purpose,
            request: CompletionRequest,
        ) -> BoxFuture<'a, Result<Completion, ApiError>> {
            self.requests.lock().unwrap().push(request);
            Box::pin(async move {
                self.responses.lock().unwrap().pop_front().unwrap_or_else(|| {
                    Err(ApiError::with_message(ErrorCode::Internal, "无模拟响应"))
                })
            })
        }
    }

    fn completion(text: &str) -> Result<Completion, ApiError> {
        Ok(Completion {
            content: text.to_string(),
            model: "mock".into(),
        })
    }

    fn seed_paper(db: &Database) -> String {
        db.with_conn(|conn| {
            repo::insert_paper(
                conn,
                &repo::PaperRow {
                    id: "p1".into(),
                    name: "物理单元卷".into(),
                    stage: "初中".into(),
                    subject: "物理".into(),
                    difficulty: "中等".into(),
                    total_score: 10,
                    duration_minutes: 60,
                    listen_max_plays: None,
                    content_json: json!({
                        "framework": [],
                        "questions": [
                            {
                                "id": "q1", "type": "single_choice", "score": 10.0,
                                "stem": "秘密题干内容：下列哪项正确？",
                                "options": ["A. 甲", "B. 乙"],
                                "answer": "A", "criteria": null
                            }
                        ]
                    })
                    .to_string(),
                    created_at: "2026-12-20T00:00:00Z".into(),
                    updated_at: "2026-12-20T00:00:00Z".into(),
                },
            )
        })
        .unwrap();
        "p1".into()
    }

    fn seed_exam(db: &Database, paper_id: &str, status: &str) {
        db.with_conn(|conn| {
            repo::insert_exam_record(
                conn,
                &repo::ExamRecordRow {
                    id: format!("exam-{status}"),
                    paper_id: paper_id.into(),
                    status: status.into(),
                    started_at: "2026-12-20T00:00:00Z".into(),
                    deadline_at: "2026-12-20T01:00:00Z".into(),
                    submitted_at: None,
                    answers_json: json!({ "q1": "B" }).to_string(),
                    listen_usage_json: "{}".into(),
                    total_score: None,
                    grading_json: if status == "graded" {
                        Some(json!({ "items": [{ "question_id": "q1", "score": 0.0, "max_score": 10.0, "standard_answer": "A", "reasoning": "选错" }] }).to_string())
                    } else {
                        None
                    },
                },
            )
        })
        .unwrap();
    }

    /// 占位：让 EventSink 导入不告警（对话任务不经 Progress 上报事件）。
    #[allow(dead_code)]
    struct _UnusedSink;
    impl EventSink for _UnusedSink {
        fn emit(&self, _event: &str, _payload: Value) {}
    }

    #[test]
    fn answering_phase_blocks_out_of_scope_without_calling_model() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "answering");
        let user_id =
            record_user_message(&db, &paper_id, "第1题选哪个？", false, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![]);

        let result = tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, "第1题选哪个？", false,
        ))
        .unwrap();

        assert_eq!(result["message"], phrases::OUT_OF_SCOPE_REPLY);
        assert_eq!(ai.calls(), 0, "越界请求直接固定话术，不调用模型");
        assert_eq!(list_messages(&db, &paper_id).unwrap().len(), 2);
    }

    #[test]
    fn answering_phase_injects_guardrail_and_attached_context_not_persisted() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "answering");
        let user_id =
            record_user_message(&db, &paper_id, "什么是定义域？", true, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![completion("定义域是自变量的取值范围。")]);

        let result = tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, "什么是定义域？", true,
        ))
        .unwrap();

        assert_eq!(result["message"], "定义域是自变量的取值范围。");

        let requests = ai.requests.lock().unwrap();
        let request = requests.first().unwrap();
        let system = request.system.as_deref().unwrap();
        assert!(system.contains(phrases::OUT_OF_SCOPE_REPLY), "系统提示应固化固定话术");
        assert!(system.contains("秘密题干内容"), "勾选附带后模型上下文应含界面内容");
        assert!(!system.contains("\"answer\""), "附带预览不得包含标准答案");
        assert_eq!(request.user, "什么是定义域？");

        // 附带内容不落盘为可见消息（BR-021）
        let messages = list_messages(&db, &paper_id).unwrap();
        assert_eq!(messages.len(), 2);
        assert!(messages.iter().all(|m| !m.content.contains("秘密题干内容")));
        assert!(messages[0].context_attached);
        assert!(!messages[1].context_attached);
    }

    #[test]
    fn post_check_intercepts_model_answer_leak() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "answering");
        let user_id =
            record_user_message(&db, &paper_id, "帮我讲讲这道题。", false, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![completion("第1题的正确答案是 A，应该选 A。")]);

        let result = tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, "帮我讲讲这道题。", false,
        ))
        .unwrap();

        assert_eq!(result["message"], phrases::OUT_OF_SCOPE_REPLY);
        assert_eq!(result["replaced"], true);
    }

    #[test]
    fn question_check_output_is_reduced_to_fixed_verdict() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "answering");
        let content = "第6题是不是出错了？";
        let user_id = record_user_message(&db, &paper_id, content, false, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![completion(
            "该题题目确实存在问题，因为题面缺少时间条件。",
        )]);

        let result = tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, content, false,
        ))
        .unwrap();

        assert_eq!(result["message"], phrases::QUESTION_ERROR_REPLY);
        assert_eq!(result["replaced"], true);
    }

    #[test]
    fn pending_phase_stays_restricted_but_graded_phase_is_free() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "pending");
        assert_eq!(phase_for_paper(&db, &paper_id).unwrap(), ChatPhase::Restricted);

        let content = "第1题选哪个？";
        let user_id = record_user_message(&db, &paper_id, content, false, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![]);
        let result = tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, content, false,
        ))
        .unwrap();
        assert_eq!(result["message"], phrases::OUT_OF_SCOPE_REPLY);

        // 判分完成后解除限制（BR-008）
        let db2 = Database::open_in_memory().unwrap();
        let paper2 = seed_paper(&db2);
        seed_exam(&db2, &paper2, "graded");
        assert_eq!(phase_for_paper(&db2, &paper2).unwrap(), ChatPhase::Free);

        let question = "第1题答案是什么？";
        let uid = record_user_message(&db2, &paper2, question, false, 1_797_379_200).unwrap();
        let reply = "第1题的答案是 A，因为甲符合题意。";
        let ai2 = FakeProvider::new(vec![completion(reply)]);
        let result2 = tauri::async_runtime::block_on(run_chat_task(
            &db2, &ai2, &paper2, &uid, question, false,
        ))
        .unwrap();
        assert_eq!(result2["message"], reply, "判分后不受护栏替换");
        let system = ai2.requests.lock().unwrap()[0].system.clone().unwrap();
        assert!(system.contains("试卷与答卷信息"), "判分后上下文应包含试卷与答卷");
        assert!(system.contains("判分结果"));
    }

    #[test]
    fn history_is_limited_to_latest_twenty_messages() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        seed_exam(&db, &paper_id, "graded");
        db.with_conn(|conn| {
            for index in 0..25 {
                repo::insert_chat_message(
                    conn,
                    &repo::ChatMessageRow {
                        id: format!("old-{index}"),
                        paper_id: paper_id.clone(),
                        role: if index % 2 == 0 { "user" } else { "assistant" }.into(),
                        content: format!("历史消息 {index}"),
                        context_attached: false,
                        created_at: format!("2026-12-20T00:00:{index:02}Z"),
                    },
                )?;
            }
            Ok(())
        })
        .unwrap();

        let content = "什么是定义域？";
        let user_id = record_user_message(&db, &paper_id, content, false, 1_797_379_200).unwrap();
        let ai = FakeProvider::new(vec![completion("定义域是自变量的取值范围。")]);
        tauri::async_runtime::block_on(run_chat_task(
            &db, &ai, &paper_id, &user_id, content, false,
        ))
        .unwrap();

        let requests = ai.requests.lock().unwrap();
        let history = &requests[0].history;
        assert_eq!(history.len(), 20);
        assert_eq!(history[0].content, "历史消息 5");
        assert_eq!(history[19].content, "历史消息 24");
    }

    #[test]
    fn clear_messages_empties_history() {
        let db = Database::open_in_memory().unwrap();
        let paper_id = seed_paper(&db);
        record_user_message(&db, &paper_id, "你好", false, 1_797_379_200).unwrap();
        assert_eq!(list_messages(&db, &paper_id).unwrap().len(), 1);

        clear_messages(&db, &paper_id).unwrap();
        assert!(list_messages(&db, &paper_id).unwrap().is_empty());

        let err: ApiError = clear_messages(&db, "nope").unwrap_err().into();
        assert_eq!(err.code, ErrorCode::PaperNotFound);
    }
}
