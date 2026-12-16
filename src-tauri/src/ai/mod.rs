//! MOD-07 AI 适配层：统一模型调用（预算、重试、解析、错误分类）。
//!
//! 规则：所有模型 HTTP 调用只出现在本模块（DR-06/R-03）。
//! - `budget`：按用途的 token 预算、温度与超时（ARCH 8.2）
//! - `parse`：响应解析与错误分类（DC-001/002/008）
//! - `client`：请求构造、重试与连通性探测

pub mod budget;
pub mod client;
pub mod parse;
pub mod prompts;
pub mod provider;

pub use budget::{budget_for, Budget, FRAMEWORK_MAX_TOKENS, VERIFY_TEMPERATURE};
pub use client::{AiClient, Completion, CompletionRequest};
pub use parse::{parse_completion_body, status_error, summarize, ParsedCompletion};
pub use provider::{BoxFuture, CompletionProvider};
