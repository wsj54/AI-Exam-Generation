//! MOD-11 IPC 接口层：命令注册、参数校验、DTO 转换、错误映射。
//!
//! 规则：本层只做参数校验、DTO 转换与错误映射，不写业务判断（R-05）。
//! 命令命名 snake_case，按领域前缀分组（paper_/exam_/grading_/chat_/settings_/generation_）。

pub mod dto;
pub mod error;

use std::sync::Arc;

use tauri::State;

pub use dto::{
    AppSettings, ChatContextView, ChatMessageView, ChatSendResult, DraftSaved, ExamDetail,
    ExamSession, ExamStatus, ExamSummary, GenerationParamsView, GenerationSessionView,
    GenerationStartInput, GenerationStartResult, GenerationTaskAck, GradingItem,
    GradingStartResult, ModelConfig, ModelConfigInput, OkResponse, PaperDetail, PaperSummary,
    Purpose, ScoreAdjustment, SectionSpec, SettingsSnapshot, TaskHandle, TaskKind, VerifyIssue,
};
pub use error::{ApiError, AppError, ErrorCode};

use tauri::{AppHandle, Emitter};

use crate::ai::CompletionProvider;
use crate::domain::chat;
use crate::domain::exam::{self, StartStrategy, SubmitMode};
use crate::domain::generation::{session as gen_session, workflow as gen_workflow};
use crate::domain::grading;
use crate::domain::library;
use crate::domain::settings::{self, app_setting::save as save_app_settings};
use crate::platform::{time, CredentialStore};
use crate::storage::Database;
use crate::tasks::Progress;

/// 在阻塞线程池中执行数据库与凭据操作（rusqlite / keyring 均为同步 API，RV-002）。
async fn run_blocking<T, F>(db: Database, operation: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce(&Database) -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || operation(&db))
        .await
        .map_err(|e| ApiError::from(AppError::Storage(format!("后台执行失败：{e}"))))?
        .map_err(ApiError::from)
}

// ---------------------------------------------------------------------------
// 设置（API-017 / API-018 / API-019）
// ---------------------------------------------------------------------------

/// 读取设置页快照：模型配置列表 + 全局设置。
#[tauri::command]
pub async fn settings_get(db: State<'_, Database>) -> Result<SettingsSnapshot, ApiError> {
    let db = db.inner().clone();
    let model_configs = run_blocking(db.clone(), |db| settings::list(db)).await?;
    let app_settings = run_blocking(db, |db| settings::app_setting::load(db)).await?;
    Ok(SettingsSnapshot {
        model_configs,
        settings: app_settings,
    })
}

/// 列出全部模型配置。
#[tauri::command]
pub async fn settings_list_model_configs(
    db: State<'_, Database>,
) -> Result<Vec<ModelConfig>, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, |db| settings::list(db)).await
}

/// 新增或编辑模型配置；密钥写入 Windows 凭据管理器，不回传前端。
#[tauri::command(rename_all = "snake_case")]
pub async fn settings_upsert_model_config(
    db: State<'_, Database>,
    store: State<'_, Arc<dyn CredentialStore>>,
    input: ModelConfigInput,
) -> Result<ModelConfig, ApiError> {
    let db = db.inner().clone();
    let store = store.inner().clone();
    run_blocking(db, move |db| settings::upsert(db, store.as_ref(), input)).await
}

/// 删除模型配置并清理其密钥。
#[tauri::command(rename_all = "snake_case")]
pub async fn settings_delete_model_config(
    db: State<'_, Database>,
    store: State<'_, Arc<dyn CredentialStore>>,
    id: String,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    let store = store.inner().clone();
    run_blocking(db, move |db| settings::delete(db, store.as_ref(), &id)).await?;
    Ok(OkResponse::ok())
}

/// 绑定或改绑用途（BR-014）；改绑只影响之后的调用。
#[tauri::command(rename_all = "snake_case")]
pub async fn settings_bind_purposes(
    db: State<'_, Database>,
    config_id: String,
    purposes: Vec<Purpose>,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| {
        settings::bind_purposes(db, &config_id, &purposes)
    })
    .await?;
    Ok(OkResponse::ok())
}

/// 更新全局设置（图片显示上限、听力默认次数）。
#[tauri::command(rename_all = "snake_case")]
pub async fn settings_update(
    db: State<'_, Database>,
    settings: AppSettings,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| save_app_settings(db, &settings)).await?;
    Ok(OkResponse::ok())
}

/// 测试指定模型配置的连通性（设置页「测试连接」）；成功返回 ok，失败带结构化错误。
#[tauri::command(rename_all = "snake_case")]
pub async fn settings_test_connection(
    ai: State<'_, crate::ai::AiClient>,
    config_id: String,
) -> Result<OkResponse, ApiError> {
    ai.inner().probe_config(&config_id).await?;
    Ok(OkResponse::ok())
}

// ---------------------------------------------------------------------------
// 试卷库（API-005～007c，TASK-201）
// ---------------------------------------------------------------------------

/// 列表/搜索（API-005）。
#[tauri::command(rename_all = "snake_case")]
pub async fn paper_list(
    db: State<'_, Database>,
    keyword: Option<String>,
) -> Result<Vec<PaperSummary>, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::list_papers(db, keyword.as_deref())).await
}

/// 试卷详情预览（API-006，不含答案与评分标准）。
#[tauri::command(rename_all = "snake_case")]
pub async fn paper_get(
    db: State<'_, Database>,
    paper_id: String,
) -> Result<PaperDetail, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::get_paper_detail(db, &paper_id)).await
}

/// 重命名试卷（API-007）。
#[tauri::command(rename_all = "snake_case")]
pub async fn paper_rename(
    db: State<'_, Database>,
    paper_id: String,
    name: String,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::rename_paper(db, &paper_id, &name)).await?;
    Ok(OkResponse::ok())
}

/// 删除试卷并级联清理关联记录（API-007）。
#[tauri::command(rename_all = "snake_case")]
pub async fn paper_delete(
    db: State<'_, Database>,
    paper_id: String,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::delete_paper(db, &paper_id)).await?;
    Ok(OkResponse::ok())
}

/// 某试卷的历次答卷（API-007b）。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_list_by_paper(
    db: State<'_, Database>,
    paper_id: String,
) -> Result<Vec<ExamSummary>, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::list_exams_by_paper(db, &paper_id)).await
}

/// 答卷详情（API-007c）。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_get(
    db: State<'_, Database>,
    exam_id: String,
) -> Result<ExamDetail, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| library::get_exam_detail(db, &exam_id)).await
}

// ---------------------------------------------------------------------------
// 作答（API-008～010 + 听力计数，TASK-401）
// ---------------------------------------------------------------------------

/// 开始或恢复作答（API-008）；存在草稿且未指定策略时返回 `DRAFT_EXISTS`。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_start(
    app: AppHandle,
    db: State<'_, Database>,
    paper_id: String,
    strategy: Option<String>,
) -> Result<ExamSession, ApiError> {
    let strategy = match strategy.as_deref() {
        None => None,
        Some(raw) => Some(StartStrategy::parse(raw).ok_or_else(|| {
            ApiError::with_message(ErrorCode::InvalidValue, format!("未知的恢复策略：{raw}"))
        })?),
    };
    let db = db.inner().clone();
    let now = time::now_unix();
    let (session, auto_submitted) =
        run_blocking(db, move |db| exam::start_exam(db, &paper_id, strategy, now)).await?;

    if auto_submitted {
        // 时间到自动交卷事件（BR-027）
        let _ = app.emit(
            crate::tasks::events::EXAM_TIMEUP,
            serde_json::json!({ "exam_id": session.exam_id }),
        );
    }
    Ok(session)
}

/// 保存草稿（API-009），返回 `{ saved_at }`。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_save_draft(
    db: State<'_, Database>,
    exam_id: String,
    answers: serde_json::Value,
    listen_usage: serde_json::Value,
) -> Result<DraftSaved, ApiError> {
    let db = db.inner().clone();
    let now = time::now_unix();
    run_blocking(db, move |db| {
        exam::save_draft(db, &exam_id, &answers, &listen_usage, now)
    })
    .await
}

/// 交卷并锁定答案（API-010）。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_submit(
    db: State<'_, Database>,
    exam_id: String,
    mode: String,
) -> Result<ExamSession, ApiError> {
    let mode = SubmitMode::parse(&mode).ok_or_else(|| {
        ApiError::with_message(ErrorCode::InvalidValue, format!("未知的交卷方式：{mode}"))
    })?;
    let db = db.inner().clone();
    let now = time::now_unix();
    run_blocking(db, move |db| exam::submit_exam(db, &exam_id, mode, now)).await
}

/// 听力播放计数（BR-012）：按音频段独立计数，达到上限拒绝。
#[tauri::command(rename_all = "snake_case")]
pub async fn exam_play_listen(
    db: State<'_, Database>,
    exam_id: String,
    audio_key: String,
) -> Result<ExamSession, ApiError> {
    let db = db.inner().clone();
    let now = time::now_unix();
    run_blocking(db, move |db| exam::play_listen(db, &exam_id, &audio_key, now)).await
}

// ---------------------------------------------------------------------------
// 出卷（API-001～004，AI-302 / AI-305）
// ---------------------------------------------------------------------------

async fn spawn_generation_job(
    runner: crate::tasks::TaskRunner,
    db: Database,
    ai: Arc<dyn CompletionProvider>,
    session_id: String,
    framework_only: bool,
) -> Result<TaskHandle, ApiError> {
    let sid = session_id.clone();
    runner
        .spawn(
            TaskKind::Generation,
            serde_json::json!({ "session_id": session_id }),
            move |progress: Progress| async move {
                if framework_only {
                    gen_workflow::run_framework_task(&db, ai.as_ref(), &progress, &sid).await
                } else {
                    gen_workflow::run_paper_task(&db, ai.as_ref(), &progress, &sid).await
                }
            },
        )
        .await
}

/// 开始出卷（API-001）：必要信息不全时只返回缺失项追问，不创建会话、不调用模型（BR-001）。
#[tauri::command(rename_all = "snake_case")]
pub async fn generation_start(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    ai: State<'_, crate::ai::AiClient>,
    input: GenerationStartInput,
) -> Result<GenerationStartResult, ApiError> {
    let missing = gen_session::missing_fields(&input);
    if !missing.is_empty() {
        return Ok(GenerationStartResult {
            session_id: None,
            task_id: None,
            missing_fields: missing.into_iter().map(str::to_string).collect(),
        });
    }

    let params = gen_session::normalize_generation_input(&input).map_err(ApiError::from)?;
    let db_clone = db.inner().clone();
    let now = time::now_unix();
    let params_for_session = params.clone();
    let session_id = run_blocking(db_clone.clone(), move |db| {
        gen_session::create_session(db, &params_for_session, now)
    })
    .await?;

    let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
    let handle = spawn_generation_job(
        runner.inner().clone(),
        db_clone,
        ai,
        session_id.clone(),
        true,
    )
    .await?;

    Ok(GenerationStartResult {
        session_id: Some(session_id),
        task_id: Some(handle.task_id),
        missing_fields: Vec::new(),
    })
}

/// 读取出卷会话当前状态（供界面渲染框架卡片、进度与暂停态）。
#[tauri::command(rename_all = "snake_case")]
pub async fn generation_get(
    db: State<'_, Database>,
    session_id: String,
) -> Result<GenerationSessionView, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| gen_session::view(db, &session_id)).await
}

/// 确认框架（API-002）：无 adjustment 时进入分段出题；带 adjustment 时重新生成框架后仍等待确认。
#[tauri::command(rename_all = "snake_case")]
pub async fn generation_confirm_framework(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    ai: State<'_, crate::ai::AiClient>,
    session_id: String,
    adjustment: Option<String>,
) -> Result<GenerationTaskAck, ApiError> {
    let db_clone = db.inner().clone();
    let sid_for_load = session_id.clone();
    let row = run_blocking(db_clone.clone(), move |db| {
        gen_session::load_row(db, &sid_for_load)
    })
    .await?;
    if row.status != gen_session::STATUS_FRAMEWORK_READY {
        return Err(ApiError::with_message(
            ErrorCode::InvalidState,
            "当前会话不在等待框架确认状态",
        ));
    }

    let adjust = adjustment
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty());
    let framework_only = adjust.is_some();

    let mut row = row;
    if framework_only {
        row.status = gen_session::STATUS_GENERATING_FRAMEWORK.to_string();
        let mut partial = gen_session::SessionPartial::from_row(&row);
        partial.phase = "framework".to_string();
        partial.error_message = None;
        partial.verify_issues.clear();
        row.partial_json = Some(partial.to_json());
    } else {
        gen_workflow::reset_for_paper(&mut row);
    }
    let row_for_save = row;
    run_blocking(db_clone.clone(), move |db| {
        gen_session::save_row(db, &row_for_save)
    })
    .await?;

    let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
    let handle = spawn_generation_job(
        runner.inner().clone(),
        db_clone,
        ai,
        session_id,
        framework_only,
    )
    .await?;
    Ok(GenerationTaskAck {
        task_id: handle.task_id,
    })
}

/// 继续未完成出卷（API-003）：`decision` 支持 continue（默认）/ restart / accept（仅核验暂停）。
#[tauri::command(rename_all = "snake_case")]
pub async fn generation_resume(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    ai: State<'_, crate::ai::AiClient>,
    session_id: String,
    decision: Option<String>,
) -> Result<GenerationTaskAck, ApiError> {
    let db_clone = db.inner().clone();
    let sid_for_load = session_id.clone();
    let mut row = run_blocking(db_clone.clone(), move |db| {
        gen_session::load_row(db, &sid_for_load)
    })
    .await?;
    let decision = decision.unwrap_or_else(|| "continue".to_string());
    let status = row.status.clone();
    let partial = gen_session::SessionPartial::from_row(&row);

    match status.as_str() {
        gen_session::STATUS_PAUSED_FAILED
        | gen_session::STATUS_GENERATING_FRAMEWORK
        | gen_session::STATUS_GENERATING_PAPER => {
            if decision == "accept" {
                return Err(ApiError::with_message(
                    ErrorCode::InvalidState,
                    "只有核验不达标的暂停状态可以接受当前结果",
                ));
            }
            let has_framework = row.framework_json.is_some();
            let paper_phase = has_framework
                && (partial.phase == "paper"
                    || status == gen_session::STATUS_GENERATING_PAPER);

            let framework_only = if decision == "restart" {
                if has_framework {
                    gen_workflow::reset_for_paper(&mut row);
                    false
                } else {
                    row.status = gen_session::STATUS_GENERATING_FRAMEWORK.to_string();
                    let mut fresh = gen_session::SessionPartial::from_row(&row);
                    fresh.phase = "framework".to_string();
                    fresh.error_message = None;
                    row.partial_json = Some(fresh.to_json());
                    true
                }
            } else if paper_phase {
                row.status = gen_session::STATUS_GENERATING_PAPER.to_string();
                let mut partial = partial;
                partial.error_message = None;
                row.partial_json = Some(partial.to_json());
                false
            } else {
                row.status = gen_session::STATUS_GENERATING_FRAMEWORK.to_string();
                let mut partial = partial;
                partial.phase = "framework".to_string();
                partial.error_message = None;
                row.partial_json = Some(partial.to_json());
                true
            };

            let row_for_save = row;
            run_blocking(db_clone.clone(), move |db| {
                gen_session::save_row(db, &row_for_save)
            })
            .await?;

            let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
            let handle = spawn_generation_job(
                runner.inner().clone(),
                db_clone,
                ai,
                session_id,
                framework_only,
            )
            .await?;
            Ok(GenerationTaskAck {
                task_id: handle.task_id,
            })
        }
        gen_session::STATUS_PAUSED_VERIFY => match decision.as_str() {
            "accept" => {
                let _paper_id = gen_workflow::accept_current_paper(&db_clone, &session_id)?;
                Ok(GenerationTaskAck {
                    task_id: String::new(),
                })
            }
            "restart" | "regenerate" => {
                gen_workflow::reset_for_paper(&mut row);
                let row_for_save = row;
                run_blocking(db_clone.clone(), move |db| {
                    gen_session::save_row(db, &row_for_save)
                })
                .await?;
                let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
                let handle = spawn_generation_job(
                    runner.inner().clone(),
                    db_clone,
                    ai,
                    session_id,
                    false,
                )
                .await?;
                Ok(GenerationTaskAck {
                    task_id: handle.task_id,
                })
            }
            _ => {
                gen_workflow::reset_verify_round(&mut row);
                let row_for_save = row;
                run_blocking(db_clone.clone(), move |db| {
                    gen_session::save_row(db, &row_for_save)
                })
                .await?;
                let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
                let handle = spawn_generation_job(
                    runner.inner().clone(),
                    db_clone,
                    ai,
                    session_id,
                    false,
                )
                .await?;
                Ok(GenerationTaskAck {
                    task_id: handle.task_id,
                })
            }
        },
        _ => Err(ApiError::with_message(
            ErrorCode::InvalidState,
            "当前会话状态不可继续",
        )),
    }
}

/// 放弃出卷（API-004）：会话置终止，不产生试卷记录。
#[tauri::command(rename_all = "snake_case")]
pub async fn generation_cancel(
    db: State<'_, Database>,
    session_id: String,
) -> Result<OkResponse, ApiError> {
    let db_clone = db.inner().clone();
    let sid = session_id.clone();
    let row = run_blocking(db_clone.clone(), move |db| {
        gen_session::load_row(db, &sid)
    })
    .await?;
    if row.paper_id.is_some() || row.status == gen_session::STATUS_SAVED {
        return Err(ApiError::with_message(
            ErrorCode::InvalidState,
            "试卷已保存，不能放弃",
        ));
    }
    let mut row = row;
    row.status = gen_session::STATUS_CANCELLED.to_string();
    row.partial_json = None;
    run_blocking(db_clone, move |db| gen_session::save_row(db, &row)).await?;
    Ok(OkResponse::ok())
}

// ---------------------------------------------------------------------------
// 判分与改分（API-011～014，AI-501 / AI-502）
// ---------------------------------------------------------------------------

async fn spawn_grading_job(
    runner: crate::tasks::TaskRunner,
    db: Database,
    ai: Arc<dyn CompletionProvider>,
    exam_id: String,
) -> Result<TaskHandle, ApiError> {
    let exam = exam_id.clone();
    runner
        .spawn(
            TaskKind::Grading,
            serde_json::json!({ "exam_id": exam_id }),
            move |progress: Progress| async move {
                grading::run_grading_task(&db, ai.as_ref(), &progress, &exam).await
            },
        )
        .await
}

/// 开始判分（API-011）：`immediate=false` 只把答卷转待判分，不启动任务（BR-005）。
#[tauri::command(rename_all = "snake_case")]
pub async fn grading_start(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    store: State<'_, Arc<dyn CredentialStore>>,
    ai: State<'_, crate::ai::AiClient>,
    exam_id: String,
    immediate: bool,
) -> Result<GradingStartResult, ApiError> {
    let db_clone = db.inner().clone();

    if !immediate {
        let target = exam_id.clone();
        let status = run_blocking(db_clone, move |db| {
            grading::mark_pending_deferred(db, &target)
        })
        .await?;
        return Ok(GradingStartResult {
            task_id: None,
            status,
        });
    }

    let store_clone = store.inner().clone();
    let db_check = db_clone.clone();
    run_blocking(db_check, move |db| {
        grading::ensure_grading_model_bound(db, store_clone.as_ref())
    })
    .await?;

    let target = exam_id.clone();
    let db_begin = db_clone.clone();
    run_blocking(db_begin, move |db| grading::begin_grading(db, &target)).await?;

    let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
    let handle = spawn_grading_job(runner.inner().clone(), db_clone, ai, exam_id).await?;
    Ok(GradingStartResult {
        task_id: Some(handle.task_id),
        status: ExamStatus::Grading,
    })
}

/// 手动重试待判分（API-012）：仅待判分状态可重试。
#[tauri::command(rename_all = "snake_case")]
pub async fn grading_retry(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    store: State<'_, Arc<dyn CredentialStore>>,
    ai: State<'_, crate::ai::AiClient>,
    exam_id: String,
) -> Result<GradingStartResult, ApiError> {
    let db_clone = db.inner().clone();
    let store_clone = store.inner().clone();
    let db_check = db_clone.clone();
    run_blocking(db_check, move |db| {
        grading::ensure_grading_model_bound(db, store_clone.as_ref())
    })
    .await?;

    let target = exam_id.clone();
    let db_begin = db_clone.clone();
    run_blocking(db_begin, move |db| grading::begin_retry(db, &target)).await?;

    let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
    let handle = spawn_grading_job(runner.inner().clone(), db_clone, ai, exam_id).await?;
    Ok(GradingStartResult {
        task_id: Some(handle.task_id),
        status: ExamStatus::Grading,
    })
}

/// 改分（API-013）：manual 直接指定分数；ai_regrade 由 AI 按说明重判。
#[tauri::command(rename_all = "snake_case")]
pub async fn grading_adjust_score(
    db: State<'_, Database>,
    ai: State<'_, crate::ai::AiClient>,
    exam_id: String,
    question_id: String,
    method: String,
    new_score: Option<f64>,
    reason: Option<String>,
) -> Result<GradingItem, ApiError> {
    let db = db.inner().clone();
    let ai = ai.inner().clone();
    grading::adjust_score(
        &db,
        &ai,
        &exam_id,
        &question_id,
        &method,
        new_score,
        reason.as_deref(),
    )
    .await
}

/// 改题并重判（API-014）：只改当前答卷的判分快照，不修改试卷内容（DEC-025）。
#[tauri::command(rename_all = "snake_case")]
pub async fn grading_edit_question(
    db: State<'_, Database>,
    ai: State<'_, crate::ai::AiClient>,
    exam_id: String,
    question_id: String,
    question: serde_json::Value,
) -> Result<GradingItem, ApiError> {
    let db = db.inner().clone();
    let ai = ai.inner().clone();
    grading::edit_question(&db, &ai, &exam_id, &question_id, question).await
}

// ---------------------------------------------------------------------------
// AI 对话（API-015/016，AI-601）
// ---------------------------------------------------------------------------

/// 读取某试卷的对话上下文：当前对话阶段（restricted/free）与历史消息。
#[tauri::command(rename_all = "snake_case")]
pub async fn chat_get(
    db: State<'_, Database>,
    paper_id: String,
) -> Result<ChatContextView, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| {
        library::get_paper_detail(db, &paper_id)?;
        let phase = chat::phase_for_paper(db, &paper_id)?;
        let messages = chat::list_messages(db, &paper_id)?;
        Ok(ChatContextView {
            paper_id,
            phase: phase.as_str().to_string(),
            messages,
        })
    })
    .await
}

/// 发送对话消息（API-015）：异步生成回复并经 `chat.reply` 事件推送。
#[tauri::command(rename_all = "snake_case")]
pub async fn chat_send(
    runner: State<'_, crate::tasks::TaskRunner>,
    db: State<'_, Database>,
    store: State<'_, Arc<dyn CredentialStore>>,
    ai: State<'_, crate::ai::AiClient>,
    paper_id: String,
    content: String,
    attach_context: Option<bool>,
) -> Result<ChatSendResult, ApiError> {
    let trimmed = content.trim().to_string();
    if trimmed.is_empty() {
        return Err(ApiError::with_message(
            ErrorCode::InvalidValue,
            "消息内容不能为空",
        ));
    }
    let attach = attach_context.unwrap_or(false);

    let db_clone = db.inner().clone();
    let store_clone = store.inner().clone();
    let pid = paper_id.clone();
    let content_for_user = trimmed.clone();
    let now = time::now_unix();
    let user_message_id = run_blocking(db_clone.clone(), move |db| {
        library::get_paper_detail(db, &pid)?;
        settings::resolve_for_purpose(db, store_clone.as_ref(), Purpose::Chat)?;
        chat::record_user_message(db, &pid, &content_for_user, attach, now)
    })
    .await?;

    let ai: Arc<dyn CompletionProvider> = Arc::new(ai.inner().clone());
    let pid_for_task = paper_id.clone();
    let user_id_for_task = user_message_id.clone();
    let content_for_task = trimmed;
    let handle = runner
        .inner()
        .clone()
        .spawn(
            TaskKind::Chat,
            serde_json::json!({ "paper_id": paper_id }),
            move |_progress: Progress| async move {
                chat::run_chat_task(
                    &db_clone,
                    ai.as_ref(),
                    &pid_for_task,
                    &user_id_for_task,
                    &content_for_task,
                    attach,
                )
                .await
            },
        )
        .await?;

    Ok(ChatSendResult {
        task_id: handle.task_id,
        user_message_id,
    })
}

/// 清空某试卷的对话记录（API-016）。
#[tauri::command(rename_all = "snake_case")]
pub async fn chat_clear(
    db: State<'_, Database>,
    paper_id: String,
) -> Result<OkResponse, ApiError> {
    let db = db.inner().clone();
    run_blocking(db, move |db| chat::clear_messages(db, &paper_id)).await?;
    Ok(OkResponse::ok())
}
