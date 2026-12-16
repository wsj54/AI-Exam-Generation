//! 模型配置（ENT-05）：CRUD、三用途绑定与解析（BR-014 / BR-017）。
//!
//! 密钥不落库：库中只存 `key_ref`，本体经 `CredentialStore` 存入 Windows 凭据管理器（DC-010）。

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::platform::{key_ref_for_model_config, CredentialStore};
use crate::storage::{repositories as repo, Database};

/// 用途绑定：聊天对话 / 出卷（含核验）/ 判分。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Purpose {
    Chat,
    Generation,
    Grading,
}

/// 对前端可见的模型配置（不含密钥，也不暴露 key_ref）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelConfig {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub purposes: Vec<Purpose>,
    pub created_at: String,
    pub updated_at: String,
}

/// 新增/编辑入参：`id` 为空表示新建；编辑时 `api_key` 为空表示不改密钥。
#[derive(Debug, Clone, Deserialize)]
pub struct ModelConfigInput {
    pub id: Option<String>,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub purposes: Vec<Purpose>,
    pub api_key: Option<String>,
}

/// 解析结果：调用方拿到的配置与密钥（仅在内存中使用）。
pub struct ResolvedModelConfig {
    pub config: ModelConfig,
    pub api_key: String,
}

static CONFIG_SEQ: AtomicU64 = AtomicU64::new(0);

fn new_config_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = CONFIG_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("config-{millis}-{seq}")
}

fn now_secs() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn invalid_config(message: impl Into<String>) -> AppError {
    AppError::Api(ApiError::with_message(ErrorCode::InvalidConfig, message))
}

fn config_not_found(id: &str) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::ConfigNotFound,
        format!("模型配置不存在：{id}"),
    ))
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn purposes_to_json(purposes: &[Purpose]) -> String {
    serde_json::to_string(purposes).unwrap_or_else(|_| "[]".to_string())
}

fn purposes_from_json(raw: &str) -> Vec<Purpose> {
    serde_json::from_str::<Vec<Purpose>>(raw).unwrap_or_default()
}

fn to_view(row: repo::ModelConfigRow) -> ModelConfig {
    ModelConfig {
        purposes: purposes_from_json(&row.purposes_json),
        id: row.id,
        name: row.name,
        base_url: row.base_url,
        model: row.model,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

fn validate_input(input: &ModelConfigInput) -> Result<(), AppError> {
    if input.name.trim().is_empty() {
        return Err(invalid_config("配置名称不能为空"));
    }
    if !input.base_url.trim().starts_with("https://") {
        return Err(invalid_config("接口地址必须以 https:// 开头"));
    }
    if input.model.trim().is_empty() {
        return Err(invalid_config("模型标识不能为空"));
    }
    Ok(())
}

/// 列出全部配置。
pub fn list(db: &Database) -> Result<Vec<ModelConfig>, AppError> {
    db.with_conn(|conn| {
        let rows = repo::list_model_configs(conn)?;
        Ok(rows.into_iter().map(to_view).collect())
    })
}

/// 新增或编辑配置；密钥在写入/更新时同步到凭据管理器。
pub fn upsert(
    db: &Database,
    store: &dyn CredentialStore,
    input: ModelConfigInput,
) -> Result<ModelConfig, AppError> {
    validate_input(&input)?;

    db.with_conn(|conn| {
        let now = now_secs();
        let purposes_json = purposes_to_json(&input.purposes);

        match input.id.as_deref() {
            Some(id) => {
                let existing = repo::get_model_config(conn, id)?.ok_or_else(|| config_not_found(id))?;
                if let Some(api_key) = non_empty(&input.api_key) {
                    store.set(&existing.key_ref, api_key)?;
                }
                let updated = repo::ModelConfigRow {
                    id: existing.id,
                    name: input.name.trim().to_string(),
                    base_url: input.base_url.trim().to_string(),
                    model: input.model.trim().to_string(),
                    purposes_json,
                    key_ref: existing.key_ref,
                    created_at: existing.created_at,
                    updated_at: now,
                };
                repo::update_model_config(conn, &updated)?;
                Ok(to_view(updated))
            }
            None => {
                let api_key = non_empty(&input.api_key)
                    .ok_or_else(|| invalid_config("新建模型配置必须提供 API Key"))?;
                let id = new_config_id();
                let key_ref = key_ref_for_model_config(&id);
                store.set(&key_ref, api_key)?;

                let row = repo::ModelConfigRow {
                    id,
                    name: input.name.trim().to_string(),
                    base_url: input.base_url.trim().to_string(),
                    model: input.model.trim().to_string(),
                    purposes_json,
                    key_ref,
                    created_at: now.clone(),
                    updated_at: now,
                };
                repo::insert_model_config(conn, &row)?;
                Ok(to_view(row))
            }
        }
    })
}

/// 删除配置并清理其密钥。
pub fn delete(db: &Database, store: &dyn CredentialStore, id: &str) -> Result<(), AppError> {
    db.with_conn(|conn| {
        let existing = repo::get_model_config(conn, id)?.ok_or_else(|| config_not_found(id))?;
        repo::delete_model_config(conn, id)?;
        let _ = store.delete(&existing.key_ref);
        Ok(())
    })
}

/// 绑定/改绑用途；改绑只影响之后的调用（BR-014）。
pub fn bind_purposes(db: &Database, id: &str, purposes: &[Purpose]) -> Result<(), AppError> {
    db.with_conn(|conn| {
        let mut existing = repo::get_model_config(conn, id)?.ok_or_else(|| config_not_found(id))?;
        existing.purposes_json = purposes_to_json(purposes);
        existing.updated_at = now_secs();
        repo::update_model_config(conn, &existing)
    })
}

/// 按用途解析出配置与密钥；未绑定返回 `NO_MODEL_BOUND`，不借用其他用途（BR-014）。
pub fn resolve_for_purpose(
    db: &Database,
    store: &dyn CredentialStore,
    purpose: Purpose,
) -> Result<ResolvedModelConfig, AppError> {
    let config = list(db)?
        .into_iter()
        .find(|config| config.purposes.contains(&purpose))
        .ok_or_else(|| AppError::Api(ApiError::new(ErrorCode::NoModelBound)))?;

    let key_ref = db.with_conn(|conn| {
        let row = repo::get_model_config(conn, &config.id)?.ok_or_else(|| config_not_found(&config.id))?;
        Ok(row.key_ref)
    })?;

    let api_key = store.get(&key_ref)?.ok_or_else(|| {
        AppError::Api(ApiError::with_message(
            ErrorCode::KeyringError,
            "未找到该配置的密钥，请重新保存配置",
        ))
    })?;

    Ok(ResolvedModelConfig { config, api_key })
}

/// 按配置 id 解析出配置与密钥；不存在返回 `CONFIG_NOT_FOUND`。
/// 供设置页「测试连接」使用（此时不要求已绑定用途）。
pub fn resolve_by_id(
    db: &Database,
    store: &dyn CredentialStore,
    id: &str,
) -> Result<ResolvedModelConfig, AppError> {
    let row = db
        .with_conn(|conn| repo::get_model_config(conn, id))?
        .ok_or_else(|| config_not_found(id))?;

    let api_key = store.get(&row.key_ref)?.ok_or_else(|| {
        AppError::Api(ApiError::with_message(
            ErrorCode::KeyringError,
            "未找到该配置的密钥，请重新保存配置",
        ))
    })?;

    Ok(ResolvedModelConfig {
        config: to_view(row),
        api_key,
    })
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct FakeStore {
        secrets: Mutex<HashMap<String, String>>,
    }

    impl CredentialStore for FakeStore {
        fn set(&self, account: &str, secret: &str) -> Result<(), AppError> {
            self.secrets
                .lock()
                .unwrap()
                .insert(account.to_string(), secret.to_string());
            Ok(())
        }

        fn get(&self, account: &str) -> Result<Option<String>, AppError> {
            Ok(self.secrets.lock().unwrap().get(account).cloned())
        }

        fn delete(&self, account: &str) -> Result<(), AppError> {
            self.secrets.lock().unwrap().remove(account);
            Ok(())
        }
    }

    fn input(name: &str) -> ModelConfigInput {
        ModelConfigInput {
            id: None,
            name: name.into(),
            base_url: "https://api.example.com/v1".into(),
            model: "example-model".into(),
            purposes: vec![Purpose::Chat],
            api_key: Some("sk-test-key".into()),
        }
    }

    #[test]
    fn create_persists_without_secret_in_db() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();

        let created = upsert(&db, &store, input("默认配置")).unwrap();
        assert_eq!(created.purposes, vec![Purpose::Chat]);
        assert!(created.id.starts_with("config-"));

        let listed = list(&db).unwrap();
        assert_eq!(listed.len(), 1);

        // 库中只有 key_ref，没有明文密钥
        let row = db
            .with_conn(|conn| repo::get_model_config(conn, &created.id))
            .unwrap()
            .unwrap();
        assert!(row.key_ref.starts_with("model-config/"));
        assert!(!row.purposes_json.contains("sk-"));

        assert_eq!(store.secrets.lock().unwrap().len(), 1);
    }

    #[test]
    fn purposes_can_be_rebound() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();
        let created = upsert(&db, &store, input("配置")).unwrap();

        bind_purposes(&db, &created.id, &[Purpose::Generation, Purpose::Grading]).unwrap();

        let config = list(&db).unwrap().pop().unwrap();
        assert_eq!(
            config.purposes,
            vec![Purpose::Generation, Purpose::Grading]
        );
    }

    #[test]
    fn update_without_key_keeps_existing_secret() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();
        let created = upsert(&db, &store, input("旧名称")).unwrap();

        let mut edit = input("新名称");
        edit.id = Some(created.id.clone());
        edit.api_key = None;
        let updated = upsert(&db, &store, edit).unwrap();

        assert_eq!(updated.name, "新名称");
        assert_eq!(
            resolve_for_purpose(&db, &store, Purpose::Chat)
                .unwrap()
                .api_key,
            "sk-test-key"
        );
    }

    #[test]
    fn delete_removes_config_and_secret() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();
        let created = upsert(&db, &store, input("配置")).unwrap();

        delete(&db, &store, &created.id).unwrap();

        assert!(list(&db).unwrap().is_empty());
        assert!(store.secrets.lock().unwrap().is_empty());
        let err = match resolve_for_purpose(&db, &store, Purpose::Chat) {
            Err(error) => error,
            Ok(_) => panic!("未绑定用途时应返回 NO_MODEL_BOUND"),
        };
        assert_eq!(
            err.to_string(),
            "尚未配置该用途的模型，请到设置中绑定（NO_MODEL_BOUND）"
        );
    }

    #[test]
    fn invalid_config_is_rejected() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();

        let mut bad = input("配置");
        bad.base_url = "http://insecure.example.com".into();
        let api: ApiError = upsert(&db, &store, bad).unwrap_err().into();
        assert_eq!(api.code, ErrorCode::InvalidConfig);

        let mut no_key = input("配置");
        no_key.api_key = None;
        assert_eq!(
            upsert(&db, &store, no_key).unwrap_err().to_string().contains("API Key"),
            true
        );
    }

    #[test]
    fn unbound_purpose_never_borrows_other_config() {
        let db = Database::open_in_memory().unwrap();
        let store = FakeStore::default();
        upsert(&db, &store, input("只绑聊天")).unwrap();

        assert!(resolve_for_purpose(&db, &store, Purpose::Grading).is_err());
        assert!(resolve_for_purpose(&db, &store, Purpose::Chat).is_ok());
    }
}
