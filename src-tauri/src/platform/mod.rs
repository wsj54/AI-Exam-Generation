//! MOD-09 平台适配层：凭据读写、本机资源解析、系统通知（B/S 演进的替换点）。
//!
//! 规则：所有操作系统能力只出现在本模块（DR-07/R-03）。

pub mod credentials;
pub mod logging;
pub mod resource;
pub mod time;

pub use credentials::{key_ref_for_model_config, CredentialStore, WindowsCredentialStore};
pub use resource::{exists, resolve_path};
