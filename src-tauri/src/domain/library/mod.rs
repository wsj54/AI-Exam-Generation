//! MOD-02 试卷库：列表检索、详情预览、重命名、级联删除、答卷历史查询。
//!
//! 只读改写试卷元信息与生命周期；出卷写入与作答状态迁移由其他领域模块负责（DR-03）。

use serde_json::Value;

use crate::ipc::dto::{
    ExamDetail, ExamStatus, ExamSummary, GradingItem, PaperDetail, PaperSummary, ScoreAdjustment,
};
use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::resource;
use crate::storage::{repositories as repo, Database};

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

fn to_summary(row: repo::PaperRow, has_draft: bool) -> PaperSummary {
    PaperSummary {
        id: row.id,
        name: row.name,
        stage: row.stage,
        subject: row.subject,
        difficulty: row.difficulty,
        total_score: row.total_score as f64,
        duration_minutes: row.duration_minutes,
        has_draft,
        updated_at: row.updated_at,
    }
}

/// 列表查询（API-005）：可选关键词过滤（匹配名称/学习阶段/科目），并标注「作答中」。
pub fn list_papers(db: &Database, keyword: Option<&str>) -> Result<Vec<PaperSummary>, AppError> {
    let keyword = keyword.map(str::trim).filter(|text| !text.is_empty());
    db.with_conn(|conn| {
        let rows = repo::list_papers(conn)?;
        let mut summaries = Vec::with_capacity(rows.len());
        for row in rows {
            let has_draft = repo::has_active_draft(conn, &row.id)?;
            let summary = to_summary(row, has_draft);
            if let Some(keyword) = keyword {
                let needle = keyword.to_lowercase();
                let hit = summary.name.to_lowercase().contains(&needle)
                    || summary.stage.to_lowercase().contains(&needle)
                    || summary.subject.to_lowercase().contains(&needle);
                if !hit {
                    continue;
                }
            }
            summaries.push(summary);
        }
        Ok(summaries)
    })
}

/// 剔除答案与评分标准后的预览结构（DEC-005 / PG-002）。
fn preview_content(content_json: &str) -> (Value, Vec<String>) {
    let mut value: Value = serde_json::from_str(content_json).unwrap_or(Value::Null);
    let mut media_paths = Vec::new();

    if let Some(questions) = value.get_mut("questions").and_then(Value::as_array_mut) {
        for question in questions {
            if let Some(object) = question.as_object_mut() {
                object.remove("answer");
                object.remove("criteria");
                if let Some(path) = object
                    .get("media")
                    .and_then(|media| media.get("path"))
                    .and_then(Value::as_str)
                {
                    media_paths.push(path.to_string());
                }
            }
        }
    }

    let missing: Vec<String> = media_paths
        .into_iter()
        .filter(|path| !resource::exists(path))
        .collect();

    (value, missing)
}

/// 试卷详情（API-006）：不含答案与评分标准；标注缺失资源（ST-204）。
pub fn get_paper_detail(db: &Database, paper_id: &str) -> Result<PaperDetail, AppError> {
    db.with_conn(|conn| {
        let row = repo::get_paper(conn, paper_id)?.ok_or_else(|| paper_not_found(paper_id))?;
        let has_draft = repo::has_active_draft(conn, paper_id)?;
        let (content, missing_resources) = preview_content(&row.content_json);

        Ok(PaperDetail {
            id: row.id,
            name: row.name,
            stage: row.stage,
            subject: row.subject,
            difficulty: row.difficulty,
            total_score: row.total_score as f64,
            duration_minutes: row.duration_minutes,
            listen_max_plays: row.listen_max_plays,
            content,
            has_draft,
            created_at: row.created_at,
            updated_at: row.updated_at,
            missing_resources,
        })
    })
}

/// 重命名试卷（API-007）：不改变试卷内容与作答记录（BR-022）。
pub fn rename_paper(db: &Database, paper_id: &str, name: &str) -> Result<(), AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::Api(ApiError::with_message(
            ErrorCode::InvalidValue,
            "试卷名称不能为空",
        )));
    }
    let updated_at = crate::platform::time::to_iso(crate::platform::time::now_unix());
    db.with_conn(|conn| {
        let affected = repo::rename_paper(conn, paper_id, trimmed, &updated_at)?;
        if affected == 0 {
            return Err(paper_not_found(paper_id));
        }
        Ok(())
    })
}

/// 删除试卷（API-007）：事务内级联清理答卷、改分、对话、出卷会话（BR-026）。
pub fn delete_paper(db: &Database, paper_id: &str) -> Result<(), AppError> {
    db.with_conn(|conn| {
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Storage(format!("开启删除事务失败：{e}")))?;

        let affected = repo::delete_paper_cascade(&tx, paper_id)?;
        if affected == 0 {
            return Err(paper_not_found(paper_id));
        }

        tx.commit()
            .map_err(|e| AppError::Storage(format!("提交删除事务失败：{e}")))?;
        Ok(())
    })
}

fn status_from_row(raw: &str) -> Result<ExamStatus, AppError> {
    ExamStatus::from_db(raw)
        .ok_or_else(|| AppError::Storage(format!("未知答卷状态：{raw}")))
}

/// 某试卷的历次答卷（API-007b），按开始时间倒序。
pub fn list_exams_by_paper(db: &Database, paper_id: &str) -> Result<Vec<ExamSummary>, AppError> {
    db.with_conn(|conn| {
        if repo::get_paper(conn, paper_id)?.is_none() {
            return Err(paper_not_found(paper_id));
        }
        let rows = repo::list_exam_records_by_paper(conn, paper_id)?;
        let mut summaries = Vec::with_capacity(rows.len());
        for row in rows {
            summaries.push(ExamSummary {
                id: row.id,
                paper_id: row.paper_id,
                status: status_from_row(&row.status)?,
                started_at: row.started_at,
                deadline_at: row.deadline_at,
                submitted_at: row.submitted_at,
                total_score: row.total_score,
            });
        }
        Ok(summaries)
    })
}

/// 解析判分快照中的题目得分项（`{ "items": [...] }`）。
fn parse_grading_items(grading_json: Option<&str>) -> Vec<GradingItem> {
    grading_json
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|value| value.get("items").cloned())
        .and_then(|items| serde_json::from_value::<Vec<GradingItem>>(items).ok())
        .unwrap_or_default()
}

/// 答卷详情（API-007c）：答案、判分结果与改分历史。
pub fn get_exam_detail(db: &Database, exam_id: &str) -> Result<ExamDetail, AppError> {
    db.with_conn(|conn| {
        let record = repo::get_exam_record(conn, exam_id)?
            .ok_or_else(|| exam_not_found(exam_id))?;
        let paper = repo::get_paper(conn, &record.paper_id)?
            .ok_or_else(|| paper_not_found(&record.paper_id))?;

        let mut items = parse_grading_items(record.grading_json.as_deref());
        let changes = repo::list_score_changes_by_exam(conn, exam_id)?;
        for change in changes {
            if let Some(item) = items
                .iter_mut()
                .find(|item| item.question_id == change.question_id)
            {
                item.adjustments.push(ScoreAdjustment {
                    old_score: change.old_score,
                    new_score: change.new_score,
                    method: change.method,
                    reason: change.reason.unwrap_or_default(),
                    created_at: change.created_at,
                });
            }
        }

        Ok(ExamDetail {
            id: record.id,
            paper_id: record.paper_id,
            paper_name: paper.name,
            status: status_from_row(&record.status)?,
            started_at: record.started_at,
            deadline_at: record.deadline_at,
            submitted_at: record.submitted_at,
            answers: serde_json::from_str(&record.answers_json).unwrap_or(Value::Null),
            listen_usage: serde_json::from_str(&record.listen_usage_json).unwrap_or(Value::Null),
            total_score: record.total_score,
            items,
        })
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::storage::repositories as repo;

    fn insert_paper(db: &Database, id: &str, name: &str, stage: &str, subject: &str) {
        db.with_conn(|conn| {
            repo::insert_paper(
                conn,
                &repo::PaperRow {
                    id: id.into(),
                    name: name.into(),
                    stage: stage.into(),
                    subject: subject.into(),
                    difficulty: "中等".into(),
                    total_score: 10,
                    duration_minutes: 60,
                    listen_max_plays: Some(2),
                    content_json: json!({
                        "framework": [
                            { "section": "一、单选题", "type": "single_choice", "count": 1, "score_per_question": 3.0 },
                            { "section": "二、简答题", "type": "short_answer", "count": 1, "score_per_question": 7.0 }
                        ],
                        "questions": [
                            {
                                "id": "q1", "type": "single_choice", "score": 3.0,
                                "stem": "下列哪项正确？", "options": ["A. 甲", "B. 乙"],
                                "answer": "A", "media": null
                            },
                            {
                                "id": "q2", "type": "short_answer", "score": 7.0,
                                "stem": "简述原因。", "answer": "参考答案",
                                "criteria": "评分标准", "media": { "kind": "image", "path": "Z:/missing/preview.png" }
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

    fn insert_exam(db: &Database, id: &str, paper_id: &str, status: &str) -> repo::ExamRecordRow {
        let row = repo::ExamRecordRow {
            id: id.into(),
            paper_id: paper_id.into(),
            status: status.into(),
            started_at: "2026-12-16T10:00:00Z".into(),
            deadline_at: "2026-12-16T11:00:00Z".into(),
            submitted_at: None,
            answers_json: r#"{"q1":"A"}"#.into(),
            listen_usage_json: "{}".into(),
            total_score: None,
            grading_json: None,
        };
        db.with_conn(|conn| repo::insert_exam_record(conn, &row)).unwrap();
        row
    }

    #[test]
    fn list_and_search_papers() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "数学期中卷", "初中", "数学");
        insert_paper(&db, "p2", "物理单元卷", "高中", "物理");

        let all = list_papers(&db, None).unwrap();
        assert_eq!(all.len(), 2);

        let hit = list_papers(&db, Some("数学")).unwrap();
        assert_eq!(hit.len(), 1);
        assert_eq!(hit[0].id, "p1");
        assert!(!hit[0].has_draft);

        // 空白关键词视为不过滤
        assert_eq!(list_papers(&db, Some("   ")).unwrap().len(), 2);
    }

    #[test]
    fn list_marks_draft_flag() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "数学期中卷", "初中", "数学");
        insert_exam(&db, "e1", "p1", "answering");

        let list = list_papers(&db, None).unwrap();
        assert!(list[0].has_draft, "存在作答中答卷时应标注草稿");

        let detail = get_paper_detail(&db, "p1").unwrap();
        assert!(detail.has_draft);
    }

    #[test]
    fn detail_strips_answers_and_criteria() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "数学期中卷", "初中", "数学");

        let detail = get_paper_detail(&db, "p1").unwrap();
        let questions = detail.content["questions"].as_array().unwrap();
        assert_eq!(questions.len(), 2);
        assert!(questions[0].get("answer").is_none(), "预览不得包含答案");
        assert!(questions[1].get("criteria").is_none(), "预览不得包含评分标准");
        assert_eq!(questions[0]["stem"], "下列哪项正确？");
        assert!(detail
            .missing_resources
            .contains(&"Z:/missing/preview.png".to_string()));
    }

    #[test]
    fn missing_ids_return_specific_errors() {
        let db = Database::open_in_memory().unwrap();

        let paper_err: ApiError = get_paper_detail(&db, "nope").unwrap_err().into();
        assert_eq!(paper_err.code, ErrorCode::PaperNotFound);

        let exam_err: ApiError = get_exam_detail(&db, "nope").unwrap_err().into();
        assert_eq!(exam_err.code, ErrorCode::ExamNotFound);

        let list_err: ApiError = list_exams_by_paper(&db, "nope").unwrap_err().into();
        assert_eq!(list_err.code, ErrorCode::PaperNotFound);
    }

    #[test]
    fn rename_paper_keeps_content_and_records() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "旧名称", "初中", "数学");
        insert_exam(&db, "e1", "p1", "submitted");

        rename_paper(&db, "p1", "  新名称  ").unwrap();
        let detail = get_paper_detail(&db, "p1").unwrap();
        assert_eq!(detail.name, "新名称");
        assert_eq!(list_exams_by_paper(&db, "p1").unwrap().len(), 1);
        assert_eq!(detail.content["questions"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn rename_rejects_empty_name() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "旧名称", "初中", "数学");

        let err: ApiError = rename_paper(&db, "p1", "   ").unwrap_err().into();
        assert_eq!(err.code, ErrorCode::InvalidValue);
    }

    #[test]
    fn delete_cascades_all_related_records_only_for_target_paper() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "要删的卷", "初中", "数学");
        insert_paper(&db, "p2", "保留的卷", "高中", "物理");
        insert_exam(&db, "e1", "p1", "graded");
        insert_exam(&db, "e2", "p2", "graded");

        db.with_conn(|conn| {
            repo::insert_score_change(
                conn,
                &repo::ScoreChangeRow {
                    id: "s1".into(),
                    exam_id: "e1".into(),
                    question_id: "q1".into(),
                    old_score: 2.0,
                    new_score: 3.0,
                    method: "manual".into(),
                    reason: Some("改分".into()),
                    created_at: "2026-12-16T12:00:00Z".into(),
                },
            )?;
            repo::insert_chat_message(
                conn,
                &repo::ChatMessageRow {
                    id: "c1".into(),
                    paper_id: "p1".into(),
                    role: "user".into(),
                    content: "问题".into(),
                    context_attached: false,
                    created_at: "2026-12-16T12:00:00Z".into(),
                },
            )?;
            repo::insert_generation_session(
                conn,
                &repo::GenerationSessionRow {
                    id: "g1".into(),
                    status: "saved".into(),
                    params_json: "{}".into(),
                    framework_json: None,
                    partial_json: None,
                    paper_id: Some("p1".into()),
                },
            )
        })
        .unwrap();

        delete_paper(&db, "p1").unwrap();

        db.with_conn(|conn| {
            assert!(repo::get_paper(conn, "p1")?.is_none());
            assert!(repo::get_exam_record(conn, "e1")?.is_none());
            assert!(repo::get_score_change(conn, "s1")?.is_none());
            assert!(repo::get_chat_message(conn, "c1")?.is_none());
            assert!(repo::get_generation_session(conn, "g1")?.is_none());
            // 其他试卷不受影响（BR-026）
            assert!(repo::get_paper(conn, "p2")?.is_some());
            assert!(repo::get_exam_record(conn, "e2")?.is_some());
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn delete_unknown_paper_reports_not_found() {
        let db = Database::open_in_memory().unwrap();
        let err: ApiError = delete_paper(&db, "nope").unwrap_err().into();
        assert_eq!(err.code, ErrorCode::PaperNotFound);
    }

    #[test]
    fn multiple_exams_are_independent() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "数学期中卷", "初中", "数学");
        insert_exam(&db, "e1", "p1", "graded");
        insert_exam(&db, "e2", "p1", "submitted");

        let exams = list_exams_by_paper(&db, "p1").unwrap();
        assert_eq!(exams.len(), 2, "同一试卷多次作答互不覆盖（BR-025）");
        assert!(exams.iter().any(|exam| exam.status == ExamStatus::Graded));
        assert!(exams.iter().any(|exam| exam.status == ExamStatus::Submitted));
    }

    #[test]
    fn exam_detail_merges_grading_items_and_adjustments() {
        let db = Database::open_in_memory().unwrap();
        insert_paper(&db, "p1", "数学期中卷", "初中", "数学");
        let mut row = insert_exam(&db, "e1", "p1", "graded");
        row.total_score = Some(8.0);
        row.grading_json = Some(
            json!({
                "items": [
                    {
                        "question_id": "q1",
                        "score": 1.0,
                        "max_score": 3.0,
                        "standard_answer": "A",
                        "reasoning": "选错"
                    }
                ]
            })
            .to_string(),
        );
        db.with_conn(|conn| {
            repo::update_exam_draft(conn, "e1", &row.answers_json, &row.listen_usage_json)?;
            conn.execute(
                "UPDATE exam_record SET status = 'graded', total_score = 8.0, grading_json = ?1 WHERE id = 'e1'",
                [row.grading_json.as_deref().unwrap()],
            )
            .map_err(|e| AppError::Storage(e.to_string()))?;
            repo::insert_score_change(
                conn,
                &repo::ScoreChangeRow {
                    id: "s1".into(),
                    exam_id: "e1".into(),
                    question_id: "q1".into(),
                    old_score: 1.0,
                    new_score: 3.0,
                    method: "manual".into(),
                    reason: Some("答案正确".into()),
                    created_at: "2026-12-16T12:00:00Z".into(),
                },
            )
        })
        .unwrap();

        let detail = get_exam_detail(&db, "e1").unwrap();
        assert_eq!(detail.paper_name, "数学期中卷");
        assert_eq!(detail.status, ExamStatus::Graded);
        assert_eq!(detail.total_score, Some(8.0));
        assert_eq!(detail.items.len(), 1);
        assert_eq!(detail.items[0].adjustments.len(), 1);
        assert_eq!(detail.items[0].adjustments[0].new_score, 3.0);
        assert_eq!(detail.items[0].adjustments[0].method, "manual");
    }
}
