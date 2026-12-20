//! 各实体仓储（骨架）：当前提供写入与按主键读取，后续任务按需扩展查询、更新与删除。
//!
//! 约定：函数直接接收 `&Connection`，事务由调用方通过 `Connection::transaction` 控制；
//! 所有 SQL 只出现在本模块（DR-05）。

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::ipc::AppError;

fn db_err(context: &'static str) -> impl Fn(rusqlite::Error) -> AppError {
    move |e| AppError::Storage(format!("{context}：{e}"))
}

// ---------------------------------------------------------------------------
// 试卷（ENT-01）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct PaperRow {
    pub id: String,
    pub name: String,
    pub stage: String,
    pub subject: String,
    pub difficulty: String,
    pub total_score: i64,
    pub duration_minutes: i64,
    pub listen_max_plays: Option<i64>,
    pub content_json: String,
    pub created_at: String,
    pub updated_at: String,
}

pub fn insert_paper(conn: &Connection, row: &PaperRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO paper (id, name, stage, subject, difficulty, total_score, duration_minutes, \
         listen_max_plays, content_json, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            row.id,
            row.name,
            row.stage,
            row.subject,
            row.difficulty,
            row.total_score,
            row.duration_minutes,
            row.listen_max_plays,
            row.content_json,
            row.created_at,
            row.updated_at
        ],
    )
    .map_err(db_err("写入试卷失败"))?;
    Ok(())
}

pub fn get_paper(conn: &Connection, id: &str) -> Result<Option<PaperRow>, AppError> {
    conn.query_row(
        "SELECT id, name, stage, subject, difficulty, total_score, duration_minutes, \
         listen_max_plays, content_json, created_at, updated_at FROM paper WHERE id = ?1",
        [id],
        |row| {
            Ok(PaperRow {
                id: row.get(0)?,
                name: row.get(1)?,
                stage: row.get(2)?,
                subject: row.get(3)?,
                difficulty: row.get(4)?,
                total_score: row.get(5)?,
                duration_minutes: row.get(6)?,
                listen_max_plays: row.get(7)?,
                content_json: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        },
    )
    .optional()
    .map_err(db_err("读取试卷失败"))
}

// ---------------------------------------------------------------------------
// 答卷（ENT-02，草稿与正式答卷同表）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ExamRecordRow {
    pub id: String,
    pub paper_id: String,
    pub status: String,
    pub started_at: String,
    pub deadline_at: String,
    pub submitted_at: Option<String>,
    pub answers_json: String,
    pub listen_usage_json: String,
    pub total_score: Option<f64>,
    pub grading_json: Option<String>,
}

pub fn insert_exam_record(conn: &Connection, row: &ExamRecordRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO exam_record (id, paper_id, status, started_at, deadline_at, submitted_at, \
         answers_json, listen_usage_json, total_score, grading_json) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            row.id,
            row.paper_id,
            row.status,
            row.started_at,
            row.deadline_at,
            row.submitted_at,
            row.answers_json,
            row.listen_usage_json,
            row.total_score,
            row.grading_json
        ],
    )
    .map_err(db_err("写入答卷失败"))?;
    Ok(())
}

fn map_exam_record(row: &Row<'_>) -> rusqlite::Result<ExamRecordRow> {
    Ok(ExamRecordRow {
        id: row.get(0)?,
        paper_id: row.get(1)?,
        status: row.get(2)?,
        started_at: row.get(3)?,
        deadline_at: row.get(4)?,
        submitted_at: row.get(5)?,
        answers_json: row.get(6)?,
        listen_usage_json: row.get(7)?,
        total_score: row.get(8)?,
        grading_json: row.get(9)?,
    })
}

const EXAM_RECORD_COLUMNS: &str = "id, paper_id, status, started_at, deadline_at, submitted_at, \
     answers_json, listen_usage_json, total_score, grading_json";

pub fn get_exam_record(conn: &Connection, id: &str) -> Result<Option<ExamRecordRow>, AppError> {
    conn.query_row(
        &format!("SELECT {EXAM_RECORD_COLUMNS} FROM exam_record WHERE id = ?1"),
        [id],
        map_exam_record,
    )
    .optional()
    .map_err(db_err("读取答卷失败"))
}

pub fn list_exam_records_by_paper(
    conn: &Connection,
    paper_id: &str,
) -> Result<Vec<ExamRecordRow>, AppError> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {EXAM_RECORD_COLUMNS} FROM exam_record WHERE paper_id = ?1 ORDER BY started_at DESC"
        ))
        .map_err(db_err("准备答卷列表查询失败"))?;
    let rows = stmt
        .query_map([paper_id], map_exam_record)
        .map_err(db_err("查询答卷列表失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取答卷列表失败"))?;
    Ok(rows)
}

// ---------------------------------------------------------------------------
// 改分记录（ENT-03，只增不改）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ScoreChangeRow {
    pub id: String,
    pub exam_id: String,
    pub question_id: String,
    pub old_score: f64,
    pub new_score: f64,
    pub method: String,
    pub reason: Option<String>,
    pub created_at: String,
}

pub fn insert_score_change(conn: &Connection, row: &ScoreChangeRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO score_change (id, exam_id, question_id, old_score, new_score, method, reason, \
         created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            row.id,
            row.exam_id,
            row.question_id,
            row.old_score,
            row.new_score,
            row.method,
            row.reason,
            row.created_at
        ],
    )
    .map_err(db_err("写入改分记录失败"))?;
    Ok(())
}

pub fn get_score_change(conn: &Connection, id: &str) -> Result<Option<ScoreChangeRow>, AppError> {
    conn.query_row(
        "SELECT id, exam_id, question_id, old_score, new_score, method, reason, created_at \
         FROM score_change WHERE id = ?1",
        [id],
        |row| {
            Ok(ScoreChangeRow {
                id: row.get(0)?,
                exam_id: row.get(1)?,
                question_id: row.get(2)?,
                old_score: row.get(3)?,
                new_score: row.get(4)?,
                method: row.get(5)?,
                reason: row.get(6)?,
                created_at: row.get(7)?,
            })
        },
    )
    .optional()
    .map_err(db_err("读取改分记录失败"))
}

// ---------------------------------------------------------------------------
// 对话消息（ENT-04）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ChatMessageRow {
    pub id: String,
    pub paper_id: String,
    pub role: String,
    pub content: String,
    pub context_attached: bool,
    pub created_at: String,
}

pub fn insert_chat_message(conn: &Connection, row: &ChatMessageRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO chat_message (id, paper_id, role, content, context_attached, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            row.id,
            row.paper_id,
            row.role,
            row.content,
            row.context_attached as i64,
            row.created_at
        ],
    )
    .map_err(db_err("写入对话消息失败"))?;
    Ok(())
}

fn map_chat_message(row: &Row<'_>) -> rusqlite::Result<ChatMessageRow> {
    Ok(ChatMessageRow {
        id: row.get(0)?,
        paper_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        context_attached: row.get::<_, i64>(4)? != 0,
        created_at: row.get(5)?,
    })
}

pub fn get_chat_message(conn: &Connection, id: &str) -> Result<Option<ChatMessageRow>, AppError> {
    conn.query_row(
        "SELECT id, paper_id, role, content, context_attached, created_at \
         FROM chat_message WHERE id = ?1",
        [id],
        map_chat_message,
    )
    .optional()
    .map_err(db_err("读取对话消息失败"))
}

pub fn list_chat_messages_by_paper(
    conn: &Connection,
    paper_id: &str,
) -> Result<Vec<ChatMessageRow>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT id, paper_id, role, content, context_attached, created_at \
             FROM chat_message WHERE paper_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(db_err("准备对话列表查询失败"))?;
    let rows = stmt
        .query_map([paper_id], map_chat_message)
        .map_err(db_err("查询对话列表失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取对话列表失败"))?;
    Ok(rows)
}

/// 清空某试卷的全部对话记录（BR-023）。
pub fn delete_chat_messages_by_paper(
    conn: &Connection,
    paper_id: &str,
) -> Result<usize, AppError> {
    conn.execute("DELETE FROM chat_message WHERE paper_id = ?1", [paper_id])
        .map_err(db_err("清空对话记录失败"))
}

// ---------------------------------------------------------------------------
// 模型配置（ENT-05，密钥本体不入库）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ModelConfigRow {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub purposes_json: String,
    pub key_ref: String,
    pub created_at: String,
    pub updated_at: String,
}

pub fn insert_model_config(conn: &Connection, row: &ModelConfigRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO model_config (id, name, base_url, model, purposes_json, key_ref, created_at, \
         updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            row.id,
            row.name,
            row.base_url,
            row.model,
            row.purposes_json,
            row.key_ref,
            row.created_at,
            row.updated_at
        ],
    )
    .map_err(db_err("写入模型配置失败"))?;
    Ok(())
}

pub fn get_model_config(conn: &Connection, id: &str) -> Result<Option<ModelConfigRow>, AppError> {
    conn.query_row(
        "SELECT id, name, base_url, model, purposes_json, key_ref, created_at, updated_at \
         FROM model_config WHERE id = ?1",
        [id],
        |row| {
            Ok(ModelConfigRow {
                id: row.get(0)?,
                name: row.get(1)?,
                base_url: row.get(2)?,
                model: row.get(3)?,
                purposes_json: row.get(4)?,
                key_ref: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        },
    )
    .optional()
    .map_err(db_err("读取模型配置失败"))
}

/// 列出全部模型配置，按创建时间升序。
pub fn list_model_configs(conn: &Connection) -> Result<Vec<ModelConfigRow>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, base_url, model, purposes_json, key_ref, created_at, updated_at \
             FROM model_config ORDER BY created_at ASC",
        )
        .map_err(db_err("准备模型配置查询失败"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ModelConfigRow {
                id: row.get(0)?,
                name: row.get(1)?,
                base_url: row.get(2)?,
                model: row.get(3)?,
                purposes_json: row.get(4)?,
                key_ref: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(db_err("查询模型配置失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取模型配置列表失败"))?;
    Ok(rows)
}

/// 更新模型配置的展示信息与用途绑定（密钥引用与创建时间不变）。
pub fn update_model_config(conn: &Connection, row: &ModelConfigRow) -> Result<(), AppError> {
    conn.execute(
        "UPDATE model_config SET name = ?1, base_url = ?2, model = ?3, purposes_json = ?4, \
         updated_at = ?5 WHERE id = ?6",
        params![
            row.name,
            row.base_url,
            row.model,
            row.purposes_json,
            row.updated_at,
            row.id
        ],
    )
    .map_err(db_err("更新模型配置失败"))?;
    Ok(())
}

pub fn delete_model_config(conn: &Connection, id: &str) -> Result<usize, AppError> {
    conn.execute("DELETE FROM model_config WHERE id = ?1", [id])
        .map_err(db_err("删除模型配置失败"))
}

// ---------------------------------------------------------------------------
// 全局设置（ENT-06）
// ---------------------------------------------------------------------------

pub fn upsert_setting(conn: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO app_setting (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(db_err("写入全局设置失败"))?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, AppError> {
    conn.query_row("SELECT value FROM app_setting WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .map_err(db_err("读取全局设置失败"))
}

// ---------------------------------------------------------------------------
// 后台任务（ENT-07）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct TaskRow {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub progress_json: Option<String>,
    pub payload_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

pub fn insert_task(conn: &Connection, row: &TaskRow) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO task (id, \"type\", status, progress_json, payload_json, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            row.id,
            row.kind,
            row.status,
            row.progress_json,
            row.payload_json,
            row.created_at,
            row.updated_at
        ],
    )
    .map_err(db_err("写入后台任务失败"))?;
    Ok(())
}

pub fn get_task(conn: &Connection, id: &str) -> Result<Option<TaskRow>, AppError> {
    conn.query_row(
        "SELECT id, \"type\", status, progress_json, payload_json, created_at, updated_at \
         FROM task WHERE id = ?1",
        [id],
        |row| {
            Ok(TaskRow {
                id: row.get(0)?,
                kind: row.get(1)?,
                status: row.get(2)?,
                progress_json: row.get(3)?,
                payload_json: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        },
    )
    .optional()
    .map_err(db_err("读取后台任务失败"))
}

/// 更新任务状态（running → succeeded / failed / interrupted）。
pub fn update_task_status(
    conn: &Connection,
    id: &str,
    status: &str,
    updated_at: &str,
) -> Result<(), AppError> {
    conn.execute(
        "UPDATE task SET status = ?1, updated_at = ?2 WHERE id = ?3",
        params![status, updated_at, id],
    )
    .map_err(db_err("更新任务状态失败"))?;
    Ok(())
}

/// 按状态列出任务（用于重启后识别中断任务）。
pub fn list_tasks_by_status(conn: &Connection, status: &str) -> Result<Vec<TaskRow>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT id, \"type\", status, progress_json, payload_json, created_at, updated_at \
             FROM task WHERE status = ?1 ORDER BY created_at ASC",
        )
        .map_err(db_err("准备任务查询失败"))?;
    let rows = stmt
        .query_map([status], |row| {
            Ok(TaskRow {
                id: row.get(0)?,
                kind: row.get(1)?,
                status: row.get(2)?,
                progress_json: row.get(3)?,
                payload_json: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })
        .map_err(db_err("查询任务失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取任务列表失败"))?;
    Ok(rows)
}

/// 应用启动时把上次遗留的 running 任务标记为 interrupted，返回受影响行数。
pub fn mark_running_tasks_interrupted(
    conn: &Connection,
    updated_at: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE task SET status = 'interrupted', updated_at = ?1 WHERE status = 'running'",
        params![updated_at],
    )
    .map_err(db_err("标记中断任务失败"))
}

// ---------------------------------------------------------------------------
// 出卷会话（ENT-08）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct GenerationSessionRow {
    pub id: String,
    pub status: String,
    pub params_json: String,
    pub framework_json: Option<String>,
    pub partial_json: Option<String>,
    pub paper_id: Option<String>,
}

pub fn insert_generation_session(
    conn: &Connection,
    row: &GenerationSessionRow,
) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO generation_session (id, status, params_json, framework_json, partial_json, \
         paper_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            row.id,
            row.status,
            row.params_json,
            row.framework_json,
            row.partial_json,
            row.paper_id
        ],
    )
    .map_err(db_err("写入出卷会话失败"))?;
    Ok(())
}

pub fn get_generation_session(
    conn: &Connection,
    id: &str,
) -> Result<Option<GenerationSessionRow>, AppError> {
    conn.query_row(
        "SELECT id, status, params_json, framework_json, partial_json, paper_id \
         FROM generation_session WHERE id = ?1",
        [id],
        |row| {
            Ok(GenerationSessionRow {
                id: row.get(0)?,
                status: row.get(1)?,
                params_json: row.get(2)?,
                framework_json: row.get(3)?,
                partial_json: row.get(4)?,
                paper_id: row.get(5)?,
            })
        },
    )
    .optional()
    .map_err(db_err("读取出卷会话失败"))
}

/// 保存出卷会话的完整状态（状态、框架、部分结果与关联试卷）。
pub fn save_generation_session(conn: &Connection, row: &GenerationSessionRow) -> Result<(), AppError> {
    conn.execute(
        "UPDATE generation_session SET status = ?1, params_json = ?2, framework_json = ?3, \
         partial_json = ?4, paper_id = ?5 WHERE id = ?6",
        params![
            row.status,
            row.params_json,
            row.framework_json,
            row.partial_json,
            row.paper_id,
            row.id
        ],
    )
    .map_err(db_err("保存出卷会话失败"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 试卷库补充查询（TASK-201）
// ---------------------------------------------------------------------------

/// 列出全部试卷，按学习阶段、科目、更新时间倒序。
pub fn list_papers(conn: &Connection) -> Result<Vec<PaperRow>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, stage, subject, difficulty, total_score, duration_minutes, \
             listen_max_plays, content_json, created_at, updated_at \
             FROM paper ORDER BY stage, subject, updated_at DESC",
        )
        .map_err(db_err("准备试卷列表查询失败"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(PaperRow {
                id: row.get(0)?,
                name: row.get(1)?,
                stage: row.get(2)?,
                subject: row.get(3)?,
                difficulty: row.get(4)?,
                total_score: row.get(5)?,
                duration_minutes: row.get(6)?,
                listen_max_plays: row.get(7)?,
                content_json: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(db_err("查询试卷列表失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取试卷列表失败"))?;
    Ok(rows)
}

/// 重命名试卷；返回受影响行数（0 表示不存在）。
pub fn rename_paper(
    conn: &Connection,
    id: &str,
    name: &str,
    updated_at: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE paper SET name = ?1, updated_at = ?2 WHERE id = ?3",
        params![name, updated_at, id],
    )
    .map_err(db_err("重命名试卷失败"))
}

/// 是否存在未完成草稿（status='answering'）。
pub fn has_active_draft(conn: &Connection, paper_id: &str) -> Result<bool, AppError> {
    let count: i64 = conn
        .query_row(
            "SELECT count(*) FROM exam_record WHERE paper_id = ?1 AND status = 'answering'",
            [paper_id],
            |row| row.get(0),
        )
        .map_err(db_err("查询草稿状态失败"))?;
    Ok(count > 0)
}

/// 取某试卷最新的作答中草稿。
pub fn get_active_draft(conn: &Connection, paper_id: &str) -> Result<Option<ExamRecordRow>, AppError> {
    conn.query_row(
        &format!(
            "SELECT {EXAM_RECORD_COLUMNS} FROM exam_record \
             WHERE paper_id = ?1 AND status = 'answering' ORDER BY started_at DESC LIMIT 1"
        ),
        [paper_id],
        map_exam_record,
    )
    .optional()
    .map_err(db_err("查询作答中草稿失败"))
}

/// 按主键取单单条答卷（已存在 `get_exam_record`），此处提供按 id 删除草稿。
pub fn delete_exam_record(conn: &Connection, exam_id: &str) -> Result<usize, AppError> {
    conn.execute("DELETE FROM exam_record WHERE id = ?1", [exam_id])
        .map_err(db_err("删除草稿失败"))
}

/// 更新草稿答案与听力已用次数。
pub fn update_exam_draft(
    conn: &Connection,
    exam_id: &str,
    answers_json: &str,
    listen_usage_json: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET answers_json = ?1, listen_usage_json = ?2 WHERE id = ?3",
        params![answers_json, listen_usage_json, exam_id],
    )
    .map_err(db_err("保存草稿失败"))
}

/// 交卷：把作答中答卷置为已交卷并记录交卷时间。
pub fn mark_exam_submitted(
    conn: &Connection,
    exam_id: &str,
    submitted_at: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET status = 'submitted', submitted_at = ?1 \
         WHERE id = ?2 AND status = 'answering'",
        params![submitted_at, exam_id],
    )
    .map_err(db_err("交卷失败"))
}

/// 进入判分中（判分模块调用，TASK-401 状态机的判分阶段）。
pub fn mark_exam_grading(conn: &Connection, exam_id: &str) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET status = 'grading' WHERE id = ?1 AND status IN ('submitted', 'pending')",
        params![exam_id],
    )
    .map_err(db_err("更新答卷为判分中失败"))
}

/// 转待判分（交卷后稍后补算 / 判分失败）。
pub fn mark_exam_pending(conn: &Connection, exam_id: &str) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET status = 'pending' WHERE id = ?1 AND status IN ('submitted', 'grading')",
        params![exam_id],
    )
    .map_err(db_err("更新答卷为待判分失败"))
}

/// 判分完成：写入总分与判分快照并置为已判分。
pub fn mark_exam_graded(
    conn: &Connection,
    exam_id: &str,
    total_score: f64,
    grading_json: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET status = 'graded', total_score = ?1, grading_json = ?2 \
         WHERE id = ?3",
        params![total_score, grading_json, exam_id],
    )
    .map_err(db_err("更新答卷为已判分失败"))
}

/// 更新已判分答卷的总分与判分快照（改分 / 改题后）。
pub fn update_exam_grading(
    conn: &Connection,
    exam_id: &str,
    total_score: f64,
    grading_json: &str,
) -> Result<usize, AppError> {
    conn.execute(
        "UPDATE exam_record SET total_score = ?1, grading_json = ?2 WHERE id = ?3",
        params![total_score, grading_json, exam_id],
    )
    .map_err(db_err("更新判分结果失败"))
}

/// 列出某答卷的全部改分记录（按时间升序）。
pub fn list_score_changes_by_exam(
    conn: &Connection,
    exam_id: &str,
) -> Result<Vec<ScoreChangeRow>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT id, exam_id, question_id, old_score, new_score, method, reason, created_at \
             FROM score_change WHERE exam_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(db_err("准备改分记录查询失败"))?;
    let rows = stmt
        .query_map([exam_id], |row| {
            Ok(ScoreChangeRow {
                id: row.get(0)?,
                exam_id: row.get(1)?,
                question_id: row.get(2)?,
                old_score: row.get(3)?,
                new_score: row.get(4)?,
                method: row.get(5)?,
                reason: row.get(6)?,
                created_at: row.get(7)?,
            })
        })
        .map_err(db_err("查询改分记录失败"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_err("读取改分记录失败"))?;
    Ok(rows)
}

/// 删除试卷及其全部关联记录（答卷、改分、对话、出卷会话）。
/// 需在事务中调用；返回被删除的试卷行数（0 表示不存在）。
pub fn delete_paper_cascade(conn: &Connection, paper_id: &str) -> Result<usize, AppError> {
    conn.execute(
        "DELETE FROM score_change WHERE exam_id IN \
         (SELECT id FROM exam_record WHERE paper_id = ?1)",
        [paper_id],
    )
    .map_err(db_err("级联删除改分记录失败"))?;
    conn.execute("DELETE FROM exam_record WHERE paper_id = ?1", [paper_id])
        .map_err(db_err("级联删除答卷失败"))?;
    conn.execute("DELETE FROM chat_message WHERE paper_id = ?1", [paper_id])
        .map_err(db_err("级联删除对话记录失败"))?;
    conn.execute(
        "DELETE FROM generation_session WHERE paper_id = ?1",
        [paper_id],
    )
    .map_err(db_err("级联删除出卷会话失败"))?;
    conn.execute("DELETE FROM paper WHERE id = ?1", [paper_id])
        .map_err(db_err("删除试卷失败"))
}
