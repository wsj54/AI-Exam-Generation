//! 凭据读写适配：密钥只存 Windows 凭据管理器，不落盘、不进日志（NFR-005 / DC-010）。

use crate::ipc::{ApiError, AppError, ErrorCode};

/// 凭据服务名，固定不变以便迁移与排查。
pub const SERVICE_NAME: &str = "ai-exam-generation";

/// 模型配置的凭据引用名规则（写入 `model_config.key_ref`）。
pub fn key_ref_for_model_config(config_id: &str) -> String {
    format!("model-config/{config_id}")
}

/// 凭据存储抽象：领域模块依赖本 trait，便于测试替身（ARCH 7.2）。
pub trait CredentialStore: Send + Sync {
    fn set(&self, account: &str, secret: &str) -> Result<(), AppError>;
    fn get(&self, account: &str) -> Result<Option<String>, AppError>;
    fn delete(&self, account: &str) -> Result<(), AppError>;
}

/// Windows 凭据管理器实现（`keyring`，DEC-008）。
pub struct WindowsCredentialStore {
    service: String,
}

impl WindowsCredentialStore {
    pub fn new() -> Self {
        Self {
            service: SERVICE_NAME.to_string(),
        }
    }
}

impl Default for WindowsCredentialStore {
    fn default() -> Self {
        Self::new()
    }
}

fn keyring_error(err: keyring::Error) -> AppError {
    AppError::Api(ApiError::with_message(
        ErrorCode::KeyringError,
        format!("凭据管理器操作失败：{err}"),
    ))
}

impl CredentialStore for WindowsCredentialStore {
    fn set(&self, account: &str, secret: &str) -> Result<(), AppError> {
        let entry = keyring::Entry::new(&self.service, account).map_err(keyring_error)?;
        entry.set_password(secret).map_err(keyring_error)
    }

    fn get(&self, account: &str) -> Result<Option<String>, AppError> {
        let entry = keyring::Entry::new(&self.service, account).map_err(keyring_error)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(keyring_error(err)),
        }
    }

    fn delete(&self, account: &str) -> Result<(), AppError> {
        let entry = keyring::Entry::new(&self.service, account).map_err(keyring_error)?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(keyring_error(err)),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct InMemoryStore {
        secrets: Mutex<HashMap<String, String>>,
    }

    impl CredentialStore for InMemoryStore {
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

    #[test]
    fn key_ref_is_stable_and_scoped() {
        assert_eq!(key_ref_for_model_config("m1"), "model-config/m1");
        assert!(!key_ref_for_model_config("m1").contains("sk-"));
    }

    #[test]
    fn store_contract_roundtrip() {
        let store = InMemoryStore::default();
        let account = key_ref_for_model_config("m2");

        assert_eq!(store.get(&account).unwrap(), None);
        store.set(&account, "sk-secret").unwrap();
        assert_eq!(store.get(&account).unwrap(), Some("sk-secret".to_string()));
        store.delete(&account).unwrap();
        assert_eq!(store.get(&account).unwrap(), None);
    }

    /// 真实凭据管理器往返（写一条自检记录后删除）。默认忽略，需手动执行：
    /// `cargo test real_keyring_roundtrip -- --ignored --nocapture`
    #[test]
    #[ignore = "写入真实 Windows 凭据管理器，需手动执行"]
    fn real_keyring_roundtrip() {
        let store = WindowsCredentialStore::new();
        let account = "selftest/roundtrip";

        store.set(account, "sk-selftest-value").expect("写入凭据");
        let read = store.get(account).expect("读取凭据");
        assert_eq!(read.as_deref(), Some("sk-selftest-value"));
        store.delete(account).expect("删除凭据");
        assert_eq!(store.get(account).expect("删除后读取"), None);

        println!("凭据管理器往返成功，且已清理自检记录");
    }
}
