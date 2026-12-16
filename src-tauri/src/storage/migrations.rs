//! 数据库迁移：基于 `PRAGMA user_version` 顺序执行，迁移前自动备份（ARCHITECTURE 10.4）。

use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::ipc::AppError;

/// 一条迁移：版本号递增，SQL 为完整的语句批次。
pub struct Migration {
    pub version: i64,
    pub sql: &'static str,
}

/// 已登记的迁移，按版本升序；只能追加，不修改历史条目。
pub const MIGRATIONS: &[Migration] = &[Migration {
    version: 1,
    sql: include_str!("sql/001_init.sql"),
}];

/// 程序支持的最新数据库版本。
pub fn latest_version(migrations: &[Migration]) -> i64 {
    migrations.last().map(|m| m.version).unwrap_or(0)
}

/// 读取当前数据库版本。
pub fn current_version(conn: &Connection) -> Result<i64, AppError> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| AppError::Storage(format!("读取数据库版本失败：{e}")))
}

/// 备份文件路径：`data.db.bak-<备份时版本>`。
pub fn backup_path(db_path: &Path, version: i64) -> PathBuf {
    let file_name = db_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("data.db");
    db_path.with_file_name(format!("{file_name}.bak-{version}"))
}

/// 执行全部待应用的迁移。
pub fn migrate(conn: &mut Connection, db_path: Option<&Path>) -> Result<(), AppError> {
    migrate_with(conn, db_path, MIGRATIONS)
}

/// 可注入迁移列表的实现，便于测试备份与版本守卫逻辑。
pub fn migrate_with(
    conn: &mut Connection,
    db_path: Option<&Path>,
    migrations: &[Migration],
) -> Result<(), AppError> {
    let latest = latest_version(migrations);
    let current = current_version(conn)?;

    if current > latest {
        return Err(AppError::Storage(format!(
            "数据库版本 {current} 高于当前程序支持的 {latest}，请升级程序后重试"
        )));
    }

    let pending: Vec<&Migration> = migrations
        .iter()
        .filter(|migration| migration.version > current)
        .collect();

    if pending.is_empty() {
        return Ok(());
    }

    // 已有数据的库先备份；WAL 需 checkpoint 后复制，避免备份缺失未落盘页（ARCH 10.4）
    if let (Some(path), true) = (db_path, current > 0) {
        if path.exists() {
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                .map_err(|e| AppError::Storage(format!("迁移前 checkpoint 失败：{e}")))?;
            let backup = backup_path(path, current);
            std::fs::copy(path, &backup).map_err(|e| {
                AppError::Storage(format!("迁移前备份失败（{}）：{e}", backup.display()))
            })?;
        }
    }

    for migration in pending {
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Storage(format!("开启迁移事务失败：{e}")))?;
        tx.execute_batch(migration.sql).map_err(|e| {
            AppError::Storage(format!("迁移 v{} 执行失败：{e}", migration.version))
        })?;
        tx.pragma_update(None, "user_version", migration.version)
            .map_err(|e| AppError::Storage(format!("写入数据库版本失败：{e}")))?;
        tx.commit()
            .map_err(|e| AppError::Storage(format!("提交迁移事务失败：{e}")))?;
    }

    Ok(())
}
