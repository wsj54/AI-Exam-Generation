//! SQLite 连接管理（WAL 模式）。
//!
//! 规则：只有本模块持有数据库连接（DR-05/R-03）；rusqlite 为同步 API，
//! 异步上下文必须在阻塞线程池中调用 `with_conn`（RV-002）。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::Connection;

use crate::ipc::AppError;

/// 数据库文件名，位于应用数据目录下。
pub const DB_FILE_NAME: &str = "data.db";

/// 数据库句柄，可作为 Tauri 托管状态在命令间共享。
#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
    path: PathBuf,
}

impl Database {
    /// 打开（或创建）数据库，设置 pragma 并执行待应用的迁移。
    pub fn open(db_path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                AppError::Storage(format!("创建数据目录失败（{}）：{e}", parent.display()))
            })?;
        }

        let mut conn = Connection::open(db_path)
            .map_err(|e| AppError::Storage(format!("打开数据库失败（{}）：{e}", db_path.display())))?;

        apply_pragmas(&conn)?;
        super::migrations::migrate(&mut conn, Some(db_path))?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path: db_path.to_path_buf(),
        })
    }

    /// 数据目录下的默认数据库路径。
    pub fn default_path(data_dir: &Path) -> PathBuf {
        data_dir.join(DB_FILE_NAME)
    }

    /// 内存库（仅测试与一次性校验使用），同样执行迁移与 pragma。
    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, AppError> {
        let mut conn = Connection::open_in_memory()
            .map_err(|e| AppError::Storage(format!("打开内存数据库失败：{e}")))?;
        apply_pragmas(&conn)?;
        super::migrations::migrate(&mut conn, None)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path: PathBuf::from(":memory:"),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// 在独占连接上执行一段数据库操作。
    ///
    /// 调用方在异步上下文中必须先 `spawn_blocking`，否则会阻塞运行时（RV-002）。
    pub fn with_conn<T>(
        &self,
        operation: impl FnOnce(&mut Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Storage("数据库连接锁已失效，请重启应用".into()))?;
        operation(&mut guard)
    }
}

fn apply_pragmas(conn: &Connection) -> Result<(), AppError> {
    // journal_mode 会返回结果行，需用 query_row 读取
    let mode: String = conn
        .query_row("PRAGMA journal_mode=WAL", [], |row| row.get(0))
        .map_err(|e| AppError::Storage(format!("开启 WAL 失败：{e}")))?;
    if !mode.eq_ignore_ascii_case("wal") && !mode.eq_ignore_ascii_case("memory") {
        return Err(AppError::Storage(format!(
            "数据库未进入 WAL 模式（当前：{mode}）"
        )));
    }

    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| AppError::Storage(format!("开启外键约束失败：{e}")))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| AppError::Storage(format!("设置忙等超时失败：{e}")))?;

    Ok(())
}
