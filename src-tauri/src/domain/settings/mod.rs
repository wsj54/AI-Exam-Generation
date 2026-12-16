//! MOD-06 设置：模型配置、三用途绑定、全局设置与密钥委托。
//!
//! 不负责调用模型（归 MOD-07）。实现见 AI-101。

pub mod app_setting;
pub mod model_config;

pub use app_setting::{AppSettings, DEFAULT_IMAGE_MAX_WIDTH, DEFAULT_LISTEN_PLAYS};
pub use model_config::{
    bind_purposes, delete, list, resolve_by_id, resolve_for_purpose, upsert, ModelConfig,
    ModelConfigInput, Purpose, ResolvedModelConfig,
};
