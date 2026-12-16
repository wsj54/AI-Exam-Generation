//! MOD-11 IPC 接口层：命令注册、参数校验、DTO 转换、错误映射。
//!
//! 规则：本层只做参数校验、DTO 转换与错误映射，不写业务判断（R-05）。
//! 命令命名 snake_case，按领域前缀分组（paper_/exam_/grading_/chat_/settings_/generation_）。

pub mod dto;
pub mod error;

use std::sync::Arc;

use tauri::State;

pub use dto::{
    AppSettings, DraftSaved, ExamDetail, ExamSession, ExamStatus, ExamSummary, GradingItem,
    ModelConfig, ModelConfigInput, OkResponse, PaperDetail, PaperSummary, Purpose,
    ScoreAdjustment, SettingsSnapshot, TaskHandle, TaskKind,
};
pub use error::{ApiError, AppError, ErrorCode};

use tauri::{AppHandle, Emitter};

use crate::domain::exam::{self, StartStrategy, SubmitMode};
use crate::domain::library;
use crate::domain::settings::{self, app_setting::save as save_app_settings};
use crate::platform::{time, CredentialStore};
use crate::storage::Database;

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
