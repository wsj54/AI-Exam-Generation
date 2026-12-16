//! MOD-11 IPC 接口层：命令注册、参数校验、DTO 转换、错误映射。
//!
//! 规则：本层只做参数校验、DTO 转换与错误映射，不写业务判断（R-05）。
//! 命令命名 snake_case，按领域前缀分组（paper_/exam_/grading_/chat_/settings_/generation_）。

pub mod dto;
pub mod error;

use std::sync::Arc;

use tauri::State;

pub use dto::{
    AppSettings, ExamSession, ExamStatus, GradingItem, ModelConfig, ModelConfigInput, OkResponse,
    PaperSummary, Purpose, ScoreAdjustment, SettingsSnapshot, TaskHandle, TaskKind,
};
pub use error::{ApiError, AppError, ErrorCode};

use crate::domain::settings::{self, app_setting::save as save_app_settings};
use crate::platform::CredentialStore;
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

// ---------------------------------------------------------------------------
// 开发自检（INFRA-004）
// ---------------------------------------------------------------------------

/// 开发自检命令：演示长任务进度事件链路。AI-103 完成后随设置页自检面板移除。
#[tauri::command]
pub async fn demo_task(
    runner: State<'_, crate::tasks::TaskRunner>,
) -> Result<TaskHandle, ApiError> {
    let runner = runner.inner().clone();
    runner
        .spawn(
            TaskKind::Generation,
            serde_json::json!({ "demo": true }),
            |progress| async move {
                progress.progress("framework", None, "演示任务：生成框架");
                progress.progress("section", None, "演示任务：生成题目");
                progress.progress("verify", Some(1), "演示任务：核验第 1 轮");
                Ok(serde_json::json!({ "paper_id": "demo-paper" }))
            },
        )
        .await
}
