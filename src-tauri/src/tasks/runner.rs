//! 后台任务执行器（MOD-10）：登记任务、执行闭包、推送进度事件、识别中断任务。
//!
//! 规则：本模块不依赖任何领域模块（DR-04/R-04），业务以闭包提交；只有本模块向前端推送进度。

use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};

use crate::ipc::{ApiError, AppError, TaskHandle, TaskKind};
use crate::storage::{repositories as repo, Database};

use super::events;

/// 事件出口：真实实现推送到 Tauri 前端，测试实现记录事件以校验契约。
pub trait EventSink: Send + Sync + 'static {
    fn emit(&self, event: &str, payload: Value);
}

impl EventSink for AppHandle {
    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }
}

/// 任务执行期间用于上报进度的句柄。
#[derive(Clone)]
pub struct Progress {
    sink: Arc<dyn EventSink>,
    task_id: String,
    kind: TaskKind,
}

impl Progress {
    pub fn new(sink: Arc<dyn EventSink>, task_id: impl Into<String>, kind: TaskKind) -> Self {
        Self {
            sink,
            task_id: task_id.into(),
            kind,
        }
    }

    pub fn task_id(&self) -> &str {
        &self.task_id
    }

    /// 阶段进度（DC-009）：例如 framework / section / verify 与核验轮次。
    pub fn progress(&self, stage: &str, round: Option<u32>, message: &str) {
        self.sink.emit(
            events::progress_event(self.kind),
            json!({
                "task_id": self.task_id,
                "stage": stage,
                "round": round,
                "message": message,
            }),
        );
    }

    /// 判分进度（ARCH 7.1.3：`{task_id, done, total}`）。
    pub fn grading_progress(&self, done: u32, total: u32) {
        self.sink.emit(
            events::GRADING_PROGRESS,
            json!({ "task_id": self.task_id, "done": done, "total": total }),
        );
    }

    /// 完成事件；`data` 的字段会并入顶层载荷（如 `paper_id`）。
    pub fn finished(&self, data: Value) {
        let mut payload = match data {
            Value::Object(map) => map,
            other => {
                let mut map = Map::new();
                map.insert("result".into(), other);
                map
            }
        };
        payload.insert("task_id".into(), json!(self.task_id));
        self.sink
            .emit(events::finished_event(self.kind), Value::Object(payload));
    }

    /// 失败事件；载荷携带结构化错误，前端可直接展示（BR-019 / BR-006）。
    pub fn failed(&self, error: &ApiError) {
        self.sink.emit(
            events::failed_event(self.kind),
            json!({ "task_id": self.task_id, "error": error }),
        );
    }
}

/// 任务执行器，作为 Tauri 托管状态供命令使用。
#[derive(Clone)]
pub struct TaskRunner {
    sink: Arc<dyn EventSink>,
    db: Database,
}

static TASK_SEQ: AtomicU64 = AtomicU64::new(0);

fn new_task_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = TASK_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("task-{millis}-{seq}")
}

fn now_secs() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn kind_name(kind: TaskKind) -> &'static str {
    match kind {
        TaskKind::Generation => "generation",
        TaskKind::Grading => "grading",
        TaskKind::Chat => "chat",
    }
}

impl TaskRunner {
    pub fn new(app: AppHandle, db: Database) -> Self {
        Self {
            sink: Arc::new(app),
            db,
        }
    }

    /// 自定义事件出口，供测试注入记录器。
    pub fn with_sink(sink: Arc<dyn EventSink>, db: Database) -> Self {
        Self { sink, db }
    }

    /// 提交后台任务：立即返回句柄，执行结果与进度经事件推送（DEC-018）。
    pub async fn spawn<F, Fut>(
        &self,
        kind: TaskKind,
        payload: Value,
        job: F,
    ) -> Result<TaskHandle, ApiError>
    where
        F: FnOnce(Progress) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Value, ApiError>> + Send + 'static,
    {
        let task_id = new_task_id();
        let row = repo::TaskRow {
            id: task_id.clone(),
            kind: kind_name(kind).to_string(),
            status: "running".to_string(),
            progress_json: None,
            payload_json: Some(payload.to_string()),
            created_at: now_secs(),
            updated_at: now_secs(),
        };

        let db = self.db.clone();
        run_blocking(move || db.with_conn(|conn| repo::insert_task(conn, &row)))
            .await
            .map_err(ApiError::from)?;

        if let Some(logger) = crate::platform::logging::global() {
            logger.info("tasks", &format!("提交任务 {}（{}）", task_id, kind_name(kind)));
        }

        let progress = Progress::new(self.sink.clone(), task_id.clone(), kind);
        let db = self.db.clone();
        let job_progress = progress.clone();
        let job_task_id = task_id.clone();

        tauri::async_runtime::spawn(async move {
            let outcome = job(job_progress).await;

            let (status, finished_data, failure) = match outcome {
                Ok(data) => ("succeeded".to_string(), Some(data), None),
                Err(err) => ("failed".to_string(), None, Some(err)),
            };

            let update_db = db.clone();
            let update_id = job_task_id;
            let status_for_db = status.clone();
            let log_id = update_id.clone();
            let log_status = status_for_db.clone();
            let _ = run_blocking(move || {
                update_db.with_conn(|conn| {
                    repo::update_task_status(conn, &update_id, &status_for_db, &now_secs())
                })
            })
            .await;

            match (finished_data, failure) {
                (Some(data), _) => progress.finished(data),
                (None, Some(err)) => progress.failed(&err),
                (None, None) => progress.finished(json!({})),
            }

            if let Some(logger) = crate::platform::logging::global() {
                logger.info("tasks", &format!("任务 {} 结束（{}）", log_id, log_status));
            }
        });

        Ok(TaskHandle { task_id, kind })
    }

    /// 启动时调用：把上次运行遗留的 running 任务标记为 interrupted。
    pub async fn mark_interrupted_on_start(&self) -> Result<usize, AppError> {
        let db = self.db.clone();
        run_blocking(move || {
            db.with_conn(|conn| repo::mark_running_tasks_interrupted(conn, &now_secs()))
        })
        .await
    }

    /// 查询中断任务（应用重启后识别，ARCH 5.2 MOD-10）。
    pub async fn interrupted_tasks(&self) -> Result<Vec<repo::TaskRow>, AppError> {
        let db = self.db.clone();
        run_blocking(move || db.with_conn(|conn| repo::list_tasks_by_status(conn, "interrupted")))
            .await
    }
}

/// 应用启动时同步标记遗留任务为中断（在 setup 中调用，非异步上下文）。
pub fn mark_interrupted_sync(db: &Database) -> Result<usize, AppError> {
    db.with_conn(|conn| repo::mark_running_tasks_interrupted(conn, &now_secs()))
}

/// 在阻塞线程池中访问数据库（rusqlite 为同步 API，RV-002）。
async fn run_blocking<T, F>(operation: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|e| AppError::Storage(format!("数据库线程池执行失败：{e}")))?
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::ipc::ErrorCode;

    /// 记录事件，用于校验事件名与载荷契约（ARCH 7.1.3）。
    #[derive(Default)]
    struct RecordingSink {
        events: Mutex<Vec<(String, Value)>>,
    }

    impl EventSink for RecordingSink {
        fn emit(&self, event: &str, payload: Value) {
            self.events
                .lock()
                .unwrap()
                .push((event.to_string(), payload));
        }
    }

    #[test]
    fn task_ids_are_unique_and_prefixed() {
        let a = new_task_id();
        let b = new_task_id();
        assert_ne!(a, b);
        assert!(a.starts_with("task-"));
    }

    #[test]
    fn kind_names_match_event_domain() {
        assert_eq!(kind_name(TaskKind::Generation), "generation");
        assert_eq!(kind_name(TaskKind::Grading), "grading");
        assert_eq!(kind_name(TaskKind::Chat), "chat");
    }

    #[test]
    fn progress_emits_architecture_contract() {
        let sink = Arc::new(RecordingSink::default());
        let progress = Progress::new(sink.clone(), "task-1", TaskKind::Generation);

        progress.progress("framework", None, "生成框架");
        progress.progress("verify", Some(1), "第 1 轮核验");
        progress.finished(json!({ "paper_id": "p1" }));
        progress.failed(&ApiError::new(ErrorCode::AiTimeout));

        let events = sink.events.lock().unwrap();
        assert_eq!(events.len(), 4);

        assert_eq!(events[0].0, "generation.progress");
        assert_eq!(events[0].1["task_id"], "task-1");
        assert_eq!(events[0].1["stage"], "framework");
        assert!(events[0].1["round"].is_null());

        assert_eq!(events[1].1["round"], 1);

        assert_eq!(events[2].0, "generation.finished");
        assert_eq!(events[2].1["paper_id"], "p1");
        assert_eq!(events[2].1["task_id"], "task-1");

        assert_eq!(events[3].0, "generation.failed");
        assert_eq!(events[3].1["error"]["code"], "AI_TIMEOUT");
        assert_eq!(events[3].1["error"]["retryable"], true);
    }

    #[test]
    fn grading_and_chat_use_their_own_events() {
        let sink = Arc::new(RecordingSink::default());

        let grading = Progress::new(sink.clone(), "task-g", TaskKind::Grading);
        grading.progress("grade", Some(1), "逐题判分");
        grading.finished(json!({ "exam_id": "e1", "status": "graded" }));

        let chat = Progress::new(sink.clone(), "task-c", TaskKind::Chat);
        chat.finished(json!({ "message": "回复内容" }));

        let events = sink.events.lock().unwrap();
        assert_eq!(events[0].0, "grading.progress");
        assert_eq!(events[1].0, "grading.finished");
        assert_eq!(events[1].1["exam_id"], "e1");
        assert_eq!(events[2].0, "chat.reply");
    }
}
