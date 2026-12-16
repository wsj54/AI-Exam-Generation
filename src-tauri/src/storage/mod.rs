//! MOD-08 数据访问层：连接（WAL）、迁移、事务与各实体仓储。
//!
//! 规则：只有本模块持有数据库连接，SQL 只出现在本模块（DR-05/R-03）；
//! 上层在异步上下文使用时必须经阻塞线程池调用（RV-002）。

pub mod connection;
pub mod migrations;
pub mod repositories;

pub use connection::{Database, DB_FILE_NAME};

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use rusqlite::Connection;

    use super::migrations::{self, Migration};
    use super::repositories as repo;
    use super::{Database, DB_FILE_NAME};

    fn temp_db_path(case: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ai-exam-gen-test-{}-{case}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("创建测试目录");
        dir.join(DB_FILE_NAME)
    }

    fn migrated_memory_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("打开内存库");
        conn.pragma_update(None, "foreign_keys", "ON").expect("开启外键");
        migrations::migrate(&mut conn, None).expect("执行迁移");
        conn
    }

    fn table_count(conn: &Connection) -> i64 {
        conn.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
            [],
            |row| row.get(0),
        )
        .expect("统计表数量")
    }

    #[test]
    fn open_creates_schema_in_wal_mode() {
        let path = temp_db_path("open");
        let db = Database::open(&path).expect("打开数据库");

        let (mode, version, tables): (String, i64, i64) = db
            .with_conn(|conn| {
                let mode: String = conn
                    .query_row("PRAGMA journal_mode", [], |row| row.get(0))
                    .map_err(|e| crate::ipc::AppError::Storage(e.to_string()))?;
                let version = migrations::current_version(conn)?;
                Ok((mode, version, table_count(conn)))
            })
            .expect("读取数据库状态");

        assert_eq!(mode.to_lowercase(), "wal", "必须运行在 WAL 模式");
        assert_eq!(version, migrations::latest_version(migrations::MIGRATIONS));
        assert_eq!(tables, 8, "v1 应创建 8 张表");
    }

    #[test]
    fn every_table_accepts_sample_row() {
        let conn = migrated_memory_db();

        repo::insert_paper(
            &conn,
            &repo::PaperRow {
                id: "p1".into(),
                name: "数学期中卷".into(),
                stage: "初中".into(),
                subject: "数学".into(),
                difficulty: "中等".into(),
                total_score: 100,
                duration_minutes: 90,
                listen_max_plays: Some(2),
                content_json: r#"{"framework":[],"questions":[]}"#.into(),
                created_at: "2026-12-16T10:00:00Z".into(),
                updated_at: "2026-12-16T10:00:00Z".into(),
            },
        )
        .expect("写入试卷");
        assert_eq!(repo::get_paper(&conn, "p1").unwrap().unwrap().total_score, 100);

        repo::insert_exam_record(
            &conn,
            &repo::ExamRecordRow {
                id: "e1".into(),
                paper_id: "p1".into(),
                status: "answering".into(),
                started_at: "2026-12-16T10:05:00Z".into(),
                deadline_at: "2026-12-16T11:35:00Z".into(),
                submitted_at: None,
                answers_json: "{}".into(),
                listen_usage_json: "{}".into(),
                total_score: None,
                grading_json: None,
            },
        )
        .expect("写入答卷");
        assert_eq!(
            repo::list_exam_records_by_paper(&conn, "p1").unwrap().len(),
            1
        );

        repo::insert_score_change(
            &conn,
            &repo::ScoreChangeRow {
                id: "s1".into(),
                exam_id: "e1".into(),
                question_id: "q1".into(),
                old_score: 4.0,
                new_score: 5.0,
                method: "manual".into(),
                reason: Some("步骤正确".into()),
                created_at: "2026-12-16T12:00:00Z".into(),
            },
        )
        .expect("写入改分记录");
        assert_eq!(
            repo::get_score_change(&conn, "s1")
                .unwrap()
                .unwrap()
                .new_score,
            5.0
        );

        repo::insert_chat_message(
            &conn,
            &repo::ChatMessageRow {
                id: "c1".into(),
                paper_id: "p1".into(),
                role: "user".into(),
                content: "这道题是什么意思".into(),
                context_attached: false,
                created_at: "2026-12-16T12:10:00Z".into(),
            },
        )
        .expect("写入对话消息");
        assert_eq!(
            repo::list_chat_messages_by_paper(&conn, "p1").unwrap().len(),
            1
        );

        repo::insert_model_config(
            &conn,
            &repo::ModelConfigRow {
                id: "m1".into(),
                name: "默认配置".into(),
                base_url: "https://api.example.com/v1".into(),
                model: "example-model".into(),
                purposes_json: r#"["chat","generation","grading"]"#.into(),
                key_ref: "model-config-m1".into(),
                created_at: "2026-12-16T09:00:00Z".into(),
                updated_at: "2026-12-16T09:00:00Z".into(),
            },
        )
        .expect("写入模型配置");
        assert_eq!(
            repo::get_model_config(&conn, "m1").unwrap().unwrap().model,
            "example-model"
        );

        repo::upsert_setting(&conn, "image_max_width", "800").expect("写入设置");
        repo::upsert_setting(&conn, "image_max_width", "960").expect("覆盖设置");
        assert_eq!(
            repo::get_setting(&conn, "image_max_width").unwrap().unwrap(),
            "960"
        );

        repo::insert_task(
            &conn,
            &repo::TaskRow {
                id: "t1".into(),
                kind: "generation".into(),
                status: "running".into(),
                progress_json: None,
                payload_json: Some("{}".into()),
                created_at: "2026-12-16T10:00:00Z".into(),
                updated_at: "2026-12-16T10:00:00Z".into(),
            },
        )
        .expect("写入后台任务");
        assert_eq!(
            repo::get_task(&conn, "t1").unwrap().unwrap().payload_json,
            Some("{}".into())
        );

        repo::insert_generation_session(
            &conn,
            &repo::GenerationSessionRow {
                id: "g1".into(),
                status: "framework_ready".into(),
                params_json: "{}".into(),
                framework_json: None,
                partial_json: None,
                paper_id: None,
            },
        )
        .expect("写入出卷会话");
        assert_eq!(
            repo::get_generation_session(&conn, "g1")
                .unwrap()
                .unwrap()
                .status,
            "framework_ready"
        );
    }

    #[test]
    fn migration_backs_up_existing_database() {
        let path = temp_db_path("backup");

        let v1 = vec![Migration {
            version: 1,
            sql: include_str!("sql/001_init.sql"),
        }];
        {
            let mut conn = Connection::open(&path).expect("创建库");
            migrations::migrate_with(&mut conn, Some(&path), &v1).expect("执行 v1");
        }

        let v2 = vec![
            Migration {
                version: 1,
                sql: include_str!("sql/001_init.sql"),
            },
            Migration {
                version: 2,
                sql: "CREATE TABLE test_v2 (id TEXT PRIMARY KEY);",
            },
        ];
        {
            let mut conn = Connection::open(&path).expect("重新打开库");
            migrations::migrate_with(&mut conn, Some(&path), &v2).expect("执行 v2");
        }

        let backup = migrations::backup_path(&path, 1);
        assert!(backup.exists(), "升级前必须生成 data.db.bak-1 备份");
    }

    #[test]
    fn rejects_database_newer_than_program() {
        let mut conn = Connection::open_in_memory().expect("打开内存库");
        conn.pragma_update(None, "user_version", 99).expect("设置版本");

        let err = migrations::migrate(&mut conn, None).expect_err("版本过高必须拒绝");
        let message = format!("{err}");
        assert!(message.contains("高于"), "错误信息应说明版本过高：{message}");
    }

    #[test]
    fn task_status_transitions_and_interruption() {
        let conn = migrated_memory_db();
        let running_task = |id: &str| repo::TaskRow {
            id: id.to_string(),
            kind: "generation".into(),
            status: "running".into(),
            progress_json: None,
            payload_json: Some("{}".into()),
            created_at: "2026-12-16T10:00:00Z".into(),
            updated_at: "2026-12-16T10:00:00Z".into(),
        };

        repo::insert_task(&conn, &running_task("done-task")).unwrap();
        repo::insert_task(&conn, &running_task("stale-task")).unwrap();

        // 正常完成的任务
        repo::update_task_status(&conn, "done-task", "succeeded", "2026-12-16T10:05:00Z").unwrap();
        assert_eq!(
            repo::get_task(&conn, "done-task").unwrap().unwrap().status,
            "succeeded"
        );

        // 应用重启：遗留 running 任务应被标记为 interrupted
        let affected = repo::mark_running_tasks_interrupted(&conn, "2026-12-16T11:00:00Z").unwrap();
        assert_eq!(affected, 1, "只应影响遗留的 running 任务");
        assert_eq!(
            repo::list_tasks_by_status(&conn, "interrupted").unwrap().len(),
            1
        );
        assert_eq!(
            repo::get_task(&conn, "done-task").unwrap().unwrap().status,
            "succeeded",
            "已完成任务不应被改写"
        );
    }

    #[test]
    fn deleting_paper_cascades_exam_records() {
        let conn = migrated_memory_db();
        repo::insert_paper(
            &conn,
            &repo::PaperRow {
                id: "p2".into(),
                name: "语文卷".into(),
                stage: "高中".into(),
                subject: "语文".into(),
                difficulty: "简单".into(),
                total_score: 150,
                duration_minutes: 120,
                listen_max_plays: None,
                content_json: "{}".into(),
                created_at: "2026-12-16T10:00:00Z".into(),
                updated_at: "2026-12-16T10:00:00Z".into(),
            },
        )
        .expect("写入试卷");
        repo::insert_exam_record(
            &conn,
            &repo::ExamRecordRow {
                id: "e2".into(),
                paper_id: "p2".into(),
                status: "graded".into(),
                started_at: "2026-12-16T10:05:00Z".into(),
                deadline_at: "2026-12-16T12:05:00Z".into(),
                submitted_at: Some("2026-12-16T11:30:00Z".into()),
                answers_json: "{}".into(),
                listen_usage_json: "{}".into(),
                total_score: Some(120.0),
                grading_json: None,
            },
        )
        .expect("写入答卷");

        conn.execute("DELETE FROM paper WHERE id = ?1", ["p2"])
            .expect("删除试卷");

        assert!(
            repo::list_exam_records_by_paper(&conn, "p2")
                .unwrap()
                .is_empty(),
            "删除试卷应级联删除其答卷（BR-026）"
        );
    }
}
