//! MOD-03 作答：开始/恢复、计时、草稿、交卷、听力计数（BR-012/015～017/027）。
//!
//! 状态机载体为 `exam_record`：作答中即草稿态（DEC-014）；计时不可暂停（BR-015）。
//! 状态迁移的业务校验全部在本模块完成，前端不得直接改状态（ARCH 7.1.1）。

use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Map, Value};

use crate::ipc::dto::{DraftSaved, ExamSession, ExamStatus};
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::{resource, time};
use crate::storage::{repositories as repo, Database};

static EXAM_SEQ: AtomicU64 = AtomicU64::new(0);

/// 默认听力播放次数（未在试卷上指定时的兜底，BR-012）。
const DEFAULT_LISTEN_PLAYS: i64 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartStrategy {
    Continue,
    Restart,
}

impl StartStrategy {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "continue" => Some(StartStrategy::Continue),
            "restart" => Some(StartStrategy::Restart),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubmitMode {
    Manual,
    Auto,
}

impl SubmitMode {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "manual" => Some(SubmitMode::Manual),
            "auto" => Some(SubmitMode::Auto),
            _ => None,
        }
    }
}

fn paper_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::PaperNotFound,
        format!("试卷不存在：{id}"),
    ))
}

fn exam_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::ExamNotFound,
        format!("答卷不存在：{id}"),
    ))
}

fn new_exam_id(now: i64) -> String {
    let seq = EXAM_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("exam-{now}-{seq}")
}

fn parse_object(raw: &str) -> Map<String, Value> {
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

/// 试卷引用的媒体路径中，本机已不存在的那些（BR-024）。
fn missing_resources(paper: &repo::PaperRow) -> Vec<String> {
    let value: Value = serde_json::from_str(&paper.content_json).unwrap_or(Value::Null);
    let mut missing = Vec::new();
    if let Some(questions) = value.get("questions").and_then(Value::as_array) {
        for question in questions {
            if let Some(path) = question
                .get("media")
                .and_then(|media| media.get("path"))
                .and_then(Value::as_str)
            {
                if !resource::exists(path) {
                    missing.push(path.to_string());
                }
            }
        }
    }
    missing
}

fn build_session(record: &repo::ExamRecordRow, paper: &repo::PaperRow, now: i64) -> ExamSession {
    let status = ExamStatus::from_db(&record.status).unwrap_or(ExamStatus::Answering);
    let remaining_seconds = if status == ExamStatus::Answering {
        time::parse_iso(&record.deadline_at)
            .map(|deadline| (deadline - now).max(0))
            .unwrap_or(0)
    } else {
        0
    };

    ExamSession {
        exam_id: record.id.clone(),
        paper_id: record.paper_id.clone(),
        status,
        deadline_at: record.deadline_at.clone(),
        answers: serde_json::from_str(&record.answers_json).unwrap_or_else(|_| serde_json::json!({})),
        listen_usage: serde_json::from_str(&record.listen_usage_json)
            .unwrap_or_else(|_| serde_json::json!({})),
        remaining_seconds,
        missing_resources: missing_resources(paper),
    }
}

/// 复用相同逻辑的测试钩子：当前时间由调用方传入，便于覆盖超时与边界。
pub fn start_exam(
    db: &Database,
    paper_id: &str,
    strategy: Option<StartStrategy>,
    now: i64,
) -> Result<(ExamSession, bool), AppError> {
    db.with_conn(|conn| {
        let paper = repo::get_paper(conn, paper_id)?.ok_or_else(|| paper_not_found(paper_id))?;
        let draft = repo::get_active_draft(conn, paper_id)?;

        let (record, auto_submitted) = match draft {
            Some(draft) => match strategy {
                None => {
                    return Err(AppError::Api(ApiError::new(ErrorCode::DraftExists)));
                }
                Some(StartStrategy::Restart) => {
                    repo::delete_exam_record(conn, &draft.id)?;
                    (create_new(conn, &paper, now)?, false)
                }
                Some(StartStrategy::Continue) => {
                    let deadline = time::parse_iso(&draft.deadline_at).ok_or_else(|| {
                        AppError::Storage(format!("答卷截止时间格式非法：{}", draft.deadline_at))
                    })?;
                    if now >= deadline {
                        // 恢复时已超限：立即自动交卷，不询问（BR-027）
                        repo::mark_exam_submitted(conn, &draft.id, &time::to_iso(deadline))?;
                        let updated = repo::get_exam_record(conn, &draft.id)?
                            .ok_or_else(|| exam_not_found(&draft.id))?;
                        (updated, true)
                    } else {
                        (draft, false)
                    }
                }
            },
            None => {
                if strategy == Some(StartStrategy::Continue) {
                    return Err(AppError::Api(ApiError::new(ErrorCode::NoDraft)));
                }
                (create_new(conn, &paper, now)?, false)
            }
        };

        Ok((build_session(&record, &paper, now), auto_submitted))
    })
}

fn create_new(
    conn: &rusqlite::Connection,
    paper: &repo::PaperRow,
    now: i64,
) -> Result<repo::ExamRecordRow, AppError> {
    let row = repo::ExamRecordRow {
        id: new_exam_id(now),
        paper_id: paper.id.clone(),
        status: ExamStatus::Answering.as_str().to_string(),
        started_at: time::to_iso(now),
        deadline_at: time::to_iso(now + paper.duration_minutes * 60),
        submitted_at: None,
        answers_json: "{}".to_string(),
        listen_usage_json: "{}".to_string(),
        total_score: None,
        grading_json: None,
    };
    repo::insert_exam_record(conn, &row)?;
    Ok(row)
}

fn max_listen_plays(conn: &rusqlite::Connection, paper: &repo::PaperRow) -> Result<i64, AppError> {
    if let Some(plays) = paper.listen_max_plays {
        return Ok(plays.max(1));
    }
    let fallback = repo::get_setting(conn, "listen_default_plays")?
        .and_then(|raw| raw.trim().parse::<i64>().ok())
        .unwrap_or(DEFAULT_LISTEN_PLAYS);
    Ok(fallback.max(1))
}

/// 保存草稿（API-009）：答案增量合并、听力次数合并并夹紧；事务写入（NFR-003）。
pub fn save_draft(
    db: &Database,
    exam_id: &str,
    answers: &Value,
    listen_usage: &Value,
    now: i64,
) -> Result<DraftSaved, AppError> {
    db.with_conn(|conn| {
        let record = repo::get_exam_record(conn, exam_id)?
            .ok_or_else(|| exam_not_found(exam_id))?;
        if record.status != ExamStatus::Answering.as_str() {
            return Err(AppError::Api(ApiError::new(ErrorCode::ExamSubmitted)));
        }
        let paper = repo::get_paper(conn, &record.paper_id)?
            .ok_or_else(|| paper_not_found(&record.paper_id))?;
        let max_plays = max_listen_plays(conn, &paper)?;

        let mut merged_answers = parse_object(&record.answers_json);
        if let Value::Object(delta) = answers {
            for (key, value) in delta {
                merged_answers.insert(key.clone(), value.clone());
            }
        }

        // 听力计数单调不减且不超过上限
        let mut merged_usage = parse_object(&record.listen_usage_json);
        if let Value::Object(delta) = listen_usage {
            for (key, value) in delta {
                let Some(incoming) = value.as_i64() else {
                    continue;
                };
                let existing = merged_usage.get(key).and_then(Value::as_i64).unwrap_or(0);
                let next = incoming.clamp(0, max_plays).max(existing);
                merged_usage.insert(key.clone(), Value::from(next));
            }
        }

        let answers_json = Value::Object(merged_answers).to_string();
        let usage_json = Value::Object(merged_usage).to_string();
        repo::update_exam_draft(conn, exam_id, &answers_json, &usage_json)?;

        Ok(DraftSaved {
            saved_at: time::to_iso(now),
        })
    })
}

/// 交卷（API-010）：锁定答案；已交卷时幂等返回当前会话。
pub fn submit_exam(
    db: &Database,
    exam_id: &str,
    _mode: SubmitMode,
    now: i64,
) -> Result<ExamSession, AppError> {
    db.with_conn(|conn| {
        let mut record = repo::get_exam_record(conn, exam_id)?
            .ok_or_else(|| exam_not_found(exam_id))?;
        let paper = repo::get_paper(conn, &record.paper_id)?
            .ok_or_else(|| paper_not_found(&record.paper_id))?;

        if record.status == ExamStatus::Answering.as_str() {
            repo::mark_exam_submitted(conn, exam_id, &time::to_iso(now))?;
            record = repo::get_exam_record(conn, exam_id)?
                .ok_or_else(|| exam_not_found(exam_id))?;
        }

        Ok(build_session(&record, &paper, now))
    })
}

/// 听力播放计数（API 补充命令 `exam_play_listen`）：按音频段独立计数，达上限拒绝（BR-012）。
pub fn play_listen(
    db: &Database,
    exam_id: &str,
    audio_key: &str,
    now: i64,
) -> Result<ExamSession, AppError> {
    db.with_conn(|conn| {
        let record = repo::get_exam_record(conn, exam_id)?
            .ok_or_else(|| exam_not_found(exam_id))?;
        if record.status != ExamStatus::Answering.as_str() {
            return Err(AppError::Api(ApiError::new(ErrorCode::ExamSubmitted)));
        }
        let paper = repo::get_paper(conn, &record.paper_id)?
            .ok_or_else(|| paper_not_found(&record.paper_id))?;
        let max_plays = max_listen_plays(conn, &paper)?;

        let mut usage = parse_object(&record.listen_usage_json);
        let used = usage.get(audio_key).and_then(Value::as_i64).unwrap_or(0);
        if used >= max_plays {
            return Err(AppError::Api(ApiError::with_message(
                ErrorCode::InvalidState,
                format!("该音频播放次数已达上限（{max_plays} 次）"),
            )));
        }
        usage.insert(audio_key.to_string(), Value::from(used + 1));

        let usage_json = Value::Object(usage).to_string();
        repo::update_exam_draft(conn, exam_id, &record.answers_json, &usage_json)?;

        let updated = repo::get_exam_record(conn, exam_id)?
            .ok_or_else(|| exam_not_found(exam_id))?;
        Ok(build_session(&updated, &paper, now))
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn sample_paper(db: &Database, id: &str, listen_max: Option<i64>) {
        db.with_conn(|conn| {
            repo::insert_paper(
                conn,
                &repo::PaperRow {
                    id: id.into(),
                    name: "物理单元卷".into(),
                    stage: "初中".into(),
                    subject: "物理".into(),
                    difficulty: "中等".into(),
                    total_score: 10,
                    duration_minutes: 60,
                    listen_max_plays: listen_max,
                    content_json: json!({
                        "framework": [],
                        "questions": [
                            {
                                "id": "q1", "type": "single_choice", "score": 3.0,
                                "stem": "题目一", "options": ["A. 甲", "B. 乙"],
                                "answer": "A", "media": null
                            },
                            {
                                "id": "q2", "type": "single_choice", "score": 7.0,
                                "stem": "听力题", "options": ["A. 甲", "B. 乙"],
                                "answer": "B",
                                "media": { "kind": "audio", "path": "Z:/missing/listen.mp3" }
                            }
                        ]
                    })
                    .to_string(),
                    created_at: "2026-12-16T00:00:00Z".into(),
                    updated_at: "2026-12-16T00:00:00Z".into(),
                },
            )
        })
        .unwrap();
    }

    const NOW: i64 = 1_797_379_200; // 2026-12-16T00:00:00Z

    fn api_code(err: AppError) -> ErrorCode {
        let api: ApiError = err.into();
        api.code
    }

    #[test]
    fn start_creates_timed_session() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));

        let (session, auto) = start_exam(&db, "p1", None, NOW).unwrap();
        assert!(!auto);
        assert_eq!(session.status, ExamStatus::Answering);
        assert_eq!(session.remaining_seconds, 3_600);
        assert_eq!(session.answers, json!({}));
        assert_eq!(session.deadline_at, "2026-12-16T01:00:00Z");
        assert_eq!(
            session.missing_resources,
            vec!["Z:/missing/listen.mp3".to_string()],
            "引用文件不存在时应在会话中标注（BR-024）"
        );
    }

    #[test]
    fn existing_draft_requires_strategy() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        start_exam(&db, "p1", None, NOW).unwrap();

        let err = start_exam(&db, "p1", None, NOW + 10).unwrap_err();
        assert_eq!(api_code(err), ErrorCode::DraftExists);

        // continue 返回同一份草稿
        let (resumed, _) = start_exam(&db, "p1", Some(StartStrategy::Continue), NOW + 10).unwrap();
        assert_eq!(resumed.status, ExamStatus::Answering);
        assert_eq!(resumed.remaining_seconds, 3_590);

        // restart 创建新答卷，旧草稿被删除
        let (restarted, _) =
            start_exam(&db, "p1", Some(StartStrategy::Restart), NOW + 20).unwrap();
        assert_ne!(restarted.exam_id, resumed.exam_id);
        let exams = db
            .with_conn(|conn| repo::list_exam_records_by_paper(conn, "p1"))
            .unwrap();
        assert_eq!(exams.len(), 1, "放弃草稿后原草稿不应残留");
    }

    #[test]
    fn continue_without_draft_reports_no_draft() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let err = start_exam(&db, "p1", Some(StartStrategy::Continue), NOW).unwrap_err();
        assert_eq!(api_code(err), ErrorCode::NoDraft);
    }

    #[test]
    fn draft_merge_persists_and_survives_restart() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let (session, _) = start_exam(&db, "p1", None, NOW).unwrap();

        save_draft(&db, &session.exam_id, &json!({ "q1": "A" }), &json!({}), NOW + 5).unwrap();
        save_draft(
            &db,
            &session.exam_id,
            &json!({ "q2": "B" }),
            &json!({ "audio-1": 1 }),
            NOW + 10,
        )
        .unwrap();

        // 模拟重启：重新打开数据库后的读取（此处直接读库校验持久化）
        let record = db
            .with_conn(|conn| repo::get_exam_record(conn, &session.exam_id))
            .unwrap()
            .unwrap();
        let answers: Value = serde_json::from_str(&record.answers_json).unwrap();
        let usage: Value = serde_json::from_str(&record.listen_usage_json).unwrap();
        assert_eq!(answers["q1"], "A");
        assert_eq!(answers["q2"], "B", "草稿保存应为增量合并");
        assert_eq!(usage["audio-1"], 1);

        let (resumed, _) = start_exam(&db, "p1", Some(StartStrategy::Continue), NOW + 60).unwrap();
        assert_eq!(resumed.answers["q1"], "A");
        assert_eq!(resumed.listen_usage["audio-1"], 1);
        assert_eq!(resumed.remaining_seconds, 3_540);
    }

    #[test]
    fn expired_draft_auto_submits_on_resume() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let (session, _) = start_exam(&db, "p1", None, NOW).unwrap();

        let (resumed, auto) = start_exam(
            &db,
            "p1",
            Some(StartStrategy::Continue),
            NOW + 3_601,
        )
        .unwrap();
        assert!(auto, "已超限时应立即自动交卷");
        assert_eq!(resumed.status, ExamStatus::Submitted);
        assert_eq!(resumed.remaining_seconds, 0);

        // 自动交卷后不能再写草稿
        let err = save_draft(&db, &session.exam_id, &json!({}), &json!({}), NOW + 3_602).unwrap_err();
        assert_eq!(api_code(err), ErrorCode::ExamSubmitted);
    }

    #[test]
    fn submit_locks_answers() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let (session, _) = start_exam(&db, "p1", None, NOW).unwrap();

        let submitted = submit_exam(&db, &session.exam_id, SubmitMode::Manual, NOW + 30).unwrap();
        assert_eq!(submitted.status, ExamStatus::Submitted);
        assert_eq!(submitted.remaining_seconds, 0);

        let err = save_draft(&db, &session.exam_id, &json!({ "q1": "B" }), &json!({}), NOW + 31)
            .unwrap_err();
        assert_eq!(api_code(err), ErrorCode::ExamSubmitted);

        // 重复交卷幂等
        let again = submit_exam(&db, &session.exam_id, SubmitMode::Auto, NOW + 32).unwrap();
        assert_eq!(again.status, ExamStatus::Submitted);
    }

    #[test]
    fn listen_plays_count_per_audio_and_reject_over_limit() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let (session, _) = start_exam(&db, "p1", None, NOW).unwrap();

        let first = play_listen(&db, &session.exam_id, "a1", NOW + 1).unwrap();
        assert_eq!(first.listen_usage["a1"], 1);

        let second = play_listen(&db, &session.exam_id, "a1", NOW + 2).unwrap();
        assert_eq!(second.listen_usage["a1"], 2);

        // 另一段音频独立计数
        let other = play_listen(&db, &session.exam_id, "a2", NOW + 3).unwrap();
        assert_eq!(other.listen_usage["a2"], 1);

        let err = play_listen(&db, &session.exam_id, "a1", NOW + 4).unwrap_err();
        let api: ApiError = err.into();
        assert_eq!(api.code, ErrorCode::InvalidState);
        assert!(api.message.contains("上限"));
    }

    #[test]
    fn draft_save_cannot_exceed_listen_limit() {
        let db = Database::open_in_memory().unwrap();
        sample_paper(&db, "p1", Some(2));
        let (session, _) = start_exam(&db, "p1", None, NOW).unwrap();

        save_draft(&db, &session.exam_id, &json!({}), &json!({ "a1": 9 }), NOW + 1).unwrap();
        let usage: Value = db
            .with_conn(|conn| repo::get_exam_record(conn, &session.exam_id))
            .unwrap()
            .unwrap()
            .listen_usage_json
            .parse()
            .unwrap();
        assert_eq!(usage["a1"], 2, "草稿中的听力次数应被夹紧到上限");
    }

    #[test]
    fn unknown_ids_report_not_found() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(
            api_code(start_exam(&db, "nope", None, NOW).unwrap_err()),
            ErrorCode::PaperNotFound
        );
        assert_eq!(
            api_code(save_draft(&db, "nope", &json!({}), &json!({}), NOW).unwrap_err()),
            ErrorCode::ExamNotFound
        );
        assert_eq!(
            api_code(submit_exam(&db, "nope", SubmitMode::Manual, NOW).unwrap_err()),
            ErrorCode::ExamNotFound
        );
        assert_eq!(
            api_code(play_listen(&db, "nope", "a1", NOW).unwrap_err()),
            ErrorCode::ExamNotFound
        );
    }
}
