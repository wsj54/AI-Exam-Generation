//! MOD-11 IPC 接口层：命令注册、参数校验、DTO 转换、错误映射。
//!
//! 规则：本层只做参数校验、DTO 转换与错误映射，不写业务判断（R-05）。
//! 命令命名 snake_case，按领域前缀分组（paper_/exam_/grading_/chat_/settings_/generation_）。

pub mod dto;
pub mod error;

pub use dto::{
    ExamSession, ExamStatus, GradingItem, PaperSummary, ScoreAdjustment, TaskHandle, TaskKind,
};
pub use error::{ApiError, AppError, ErrorCode};

/// 契约基线占位命令：用于验证「后端错误 → 前端解析并展示」通路（INFRA-002）。
///
/// 真实实现归 AI-101（`settings_get` 读取全局设置 + 模型配置列表），届时替换本占位。
#[tauri::command]
pub async fn settings_get() -> Result<serde_json::Value, ApiError> {
    Err(ApiError::with_message(
        ErrorCode::Internal,
        "设置模块尚未实现（IPC 契约占位，由 AI-101 实现）",
    ))
}

/// 开发自检命令（INFRA-004）：演示长任务进度事件链路。INFRA-006 删除。
#[tauri::command]
pub async fn demo_task(
    runner: tauri::State<'_, crate::tasks::TaskRunner>,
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
