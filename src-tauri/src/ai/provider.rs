//! AI 适配层对外能力抽象：领域模块依赖本 trait，测试可注入固定响应（ARCH 7.2）。

use std::future::Future;
use std::pin::Pin;

use crate::domain::settings::Purpose;
use crate::ipc::ApiError;

use super::client::{AiClient, Completion, CompletionRequest};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 统一补全调用接口：业务模块不得直接拼接 HTTP（DR-06）。
pub trait CompletionProvider: Send + Sync {
    fn complete_with<'a>(
        &'a self,
        purpose: Purpose,
        request: CompletionRequest,
    ) -> BoxFuture<'a, Result<Completion, ApiError>>;
}

impl CompletionProvider for AiClient {
    fn complete_with<'a>(
        &'a self,
        purpose: Purpose,
        request: CompletionRequest,
    ) -> BoxFuture<'a, Result<Completion, ApiError>> {
        Box::pin(async move { AiClient::complete(self, purpose, request).await })
    }
}
