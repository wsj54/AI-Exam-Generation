//! 应用入口与模块装配。
//!
//! 模块边界遵循 ARCHITECTURE.md 第 5 章与 13.2 节的依赖规则：
//! 前端只经 IPC 契约访问后端；SQL 只在 storage；HTTP 只在 ai；系统能力只在 platform。

use tauri::Manager;

pub mod ai;
pub mod config;
pub mod domain;
pub mod ipc;
pub mod platform;
pub mod storage;
pub mod tasks;

pub use config::{app_dir_name, app_version, resolve_data_dir};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .setup(|app| {
            // 启动即确定数据目录并创建；开发期使用独立目录，避免污染正式数据（ARCH 13.4）
            let base = app.path().data_dir()?;
            let data_dir = config::resolve_data_dir(&base, cfg!(debug_assertions));
            std::fs::create_dir_all(&data_dir)?;

            // 日志：按日期滚动，错误摘要脱敏（DEC-024）
            let log_dir = data_dir.join("logs");
            match platform::logging::init(&log_dir) {
                Ok(logger) => {
                    let _ = platform::logging::cleanup_expired(
                        &log_dir,
                        platform::logging::KEEP_DAYS,
                    );
                    logger.info("app", "应用启动");
                }
                Err(err) => eprintln!("日志初始化失败：{err}"),
            }

            // 建库、建表并执行待应用迁移（MOD-08）
            let db_path = storage::Database::default_path(&data_dir);
            let db = storage::Database::open(&db_path)?;

            // 上次运行遗留的长任务标记为中断，供界面提示恢复或放弃（MOD-10）
            if let Err(err) = tasks::runner::mark_interrupted_sync(&db) {
                eprintln!("标记中断任务失败：{err}");
            }

            app.manage(tasks::TaskRunner::new(app.handle().clone(), db.clone()));

            // 凭据存储与 AI 适配层以托管状态共享（MOD-07 读取配置与密钥）
            let credential_store: std::sync::Arc<dyn platform::CredentialStore> =
                std::sync::Arc::new(platform::WindowsCredentialStore::new());
            app.manage(credential_store.clone());
            app.manage(ai::AiClient::new(db.clone(), credential_store));

            app.manage(db);
            Ok(())
        })
        // 命令在此注册；各板块实现后按 ARCHITECTURE 7.1.2 追加
        .invoke_handler(tauri::generate_handler![
            ipc::settings_get,
            ipc::settings_list_model_configs,
            ipc::settings_upsert_model_config,
            ipc::settings_delete_model_config,
            ipc::settings_bind_purposes,
            ipc::settings_update,
            ipc::settings_test_connection,
            ipc::paper_list,
            ipc::paper_get,
            ipc::paper_rename,
            ipc::paper_delete,
            ipc::exam_list_by_paper,
            ipc::exam_get,
            ipc::exam_start,
            ipc::exam_save_draft,
            ipc::exam_submit,
            ipc::exam_play_listen,
            ipc::generation_start,
            ipc::generation_get,
            ipc::generation_confirm_framework,
            ipc::generation_resume,
            ipc::generation_cancel,
            ipc::grading_start,
            ipc::grading_retry,
            ipc::grading_adjust_score,
            ipc::grading_edit_question,
            ipc::chat_get,
            ipc::chat_send,
            ipc::chat_clear
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        eprintln!("应用启动失败：{err}");
        std::process::exit(1);
    }
}
