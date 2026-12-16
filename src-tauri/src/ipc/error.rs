//! 统一错误契约（ARCHITECTURE 7.5、DEC-019）。
//!
//! 所有命令的错误都序列化为 `{ code, message, details?, retryable }`，
//! 前端据此做分支处理与用户提示。

use std::fmt;

use serde::Serialize;
use serde_json::Value;

/// 对外错误码。覆盖 ARCHITECTURE 7.5 全部条目，以及 7.1.2 接口表中引用的业务错误码。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    // —— 网络与模型（7.5）——
    NetworkUnavailable,
    NoModelBound,
    AiTimeout,
    AiEmptyResponse,
    AiHttpError,
    AiInvalidJson,
    // —— 出卷与资源 ——
    StructureInvalid,
    OutOfScopeType,
    ResourceMissing,
    SessionNotFound,
    // —— 作答与判分 ——
    ExamSubmitted,
    InvalidState,
    NotPending,
    NotJudged,
    DraftExists,
    NoDraft,
    NotSubmitted,
    InvalidScore,
    InvalidQuestion,
    // —— 试卷与配置 ——
    PaperNotFound,
    ExamNotFound,
    ConfigNotFound,
    InvalidConfig,
    InvalidValue,
    KeyringError,
    Internal,
}

impl ErrorCode {
    /// 全部错误码，供测试与前端类型校验使用。
    pub const ALL: [ErrorCode; 26] = [
        ErrorCode::NetworkUnavailable,
        ErrorCode::NoModelBound,
        ErrorCode::AiTimeout,
        ErrorCode::AiEmptyResponse,
        ErrorCode::AiHttpError,
        ErrorCode::AiInvalidJson,
        ErrorCode::StructureInvalid,
        ErrorCode::OutOfScopeType,
        ErrorCode::ResourceMissing,
        ErrorCode::SessionNotFound,
        ErrorCode::ExamSubmitted,
        ErrorCode::InvalidState,
        ErrorCode::NotPending,
        ErrorCode::NotJudged,
        ErrorCode::DraftExists,
        ErrorCode::NoDraft,
        ErrorCode::NotSubmitted,
        ErrorCode::InvalidScore,
        ErrorCode::InvalidQuestion,
        ErrorCode::PaperNotFound,
        ErrorCode::ExamNotFound,
        ErrorCode::ConfigNotFound,
        ErrorCode::InvalidConfig,
        ErrorCode::InvalidValue,
        ErrorCode::KeyringError,
        ErrorCode::Internal,
    ];

    /// 默认用户可读提示；具体命令可在 ApiError 中覆盖。
    pub fn default_message(self) -> &'static str {
        match self {
            ErrorCode::NetworkUnavailable => "网络不可用，请检查网络连接后重试",
            ErrorCode::NoModelBound => "尚未配置该用途的模型，请到设置中绑定",
            ErrorCode::AiTimeout => "模型响应超时，请稍后重试",
            ErrorCode::AiEmptyResponse => "模型返回内容为空，请重试",
            ErrorCode::AiHttpError => "模型服务返回错误，请稍后重试",
            ErrorCode::AiInvalidJson => "模型返回内容无法解析，请重试",
            ErrorCode::StructureInvalid => "试卷结构校验未通过",
            ErrorCode::OutOfScopeType => "该题型暂不支持",
            ErrorCode::ResourceMissing => "图片或音频文件已不存在",
            ErrorCode::SessionNotFound => "出卷会话不存在",
            ErrorCode::ExamSubmitted => "答卷已交卷，答案不能再修改",
            ErrorCode::InvalidState => "当前状态不允许该操作",
            ErrorCode::NotPending => "该答卷不在待判分状态",
            ErrorCode::NotJudged => "该答卷尚未判分",
            ErrorCode::DraftExists => "该试卷存在未完成的作答",
            ErrorCode::NoDraft => "没有可恢复的草稿",
            ErrorCode::NotSubmitted => "答卷尚未交卷",
            ErrorCode::InvalidScore => "分数不合法",
            ErrorCode::InvalidQuestion => "题目内容不合法",
            ErrorCode::PaperNotFound => "试卷不存在",
            ErrorCode::ExamNotFound => "答卷不存在",
            ErrorCode::ConfigNotFound => "模型配置不存在",
            ErrorCode::InvalidConfig => "模型配置不合法",
            ErrorCode::InvalidValue => "参数取值不合法",
            ErrorCode::KeyringError => "写入系统凭据管理器失败",
            ErrorCode::Internal => "发生内部错误，请查看日志",
        }
    }

    /// 默认是否可重试。网络与模型类失败允许重试；状态与参数类失败不允许。
    pub fn default_retryable(self) -> bool {
        matches!(
            self,
            ErrorCode::NetworkUnavailable
                | ErrorCode::AiTimeout
                | ErrorCode::AiEmptyResponse
                | ErrorCode::AiHttpError
                | ErrorCode::AiInvalidJson
        )
    }
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // 与序列化结果保持一致，避免两处映射漂移（见测试）
        let json = serde_json::to_value(self).map_err(|_| fmt::Error)?;
        match json.as_str() {
            Some(name) => f.write_str(name),
            None => Err(fmt::Error),
        }
    }
}

/// 命令错误统一结构（ARCHITECTURE 7.4 / 7.5）。
#[derive(Debug, Clone, Serialize)]
pub struct ApiError {
    pub code: ErrorCode,
    /// 用户可读提示，可直接展示在界面上
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
    pub retryable: bool,
}

impl ApiError {
    /// 使用错误码的默认提示与默认可重试性构造。
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            message: code.default_message().to_string(),
            details: None,
            retryable: code.default_retryable(),
        }
    }

    /// 覆盖默认提示，用于携带上下文（例如具体校验项）。
    pub fn with_message(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            ..Self::new(code)
        }
    }

    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn with_retryable(mut self, retryable: bool) -> Self {
        self.retryable = retryable;
        self
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}（{}）", self.message, self.code)
    }
}

impl std::error::Error for ApiError {}

/// 内部错误：领域层与基础设施层用 `thiserror` 表达，统一映射为 `ApiError`。
/// 生产路径不使用 panic（ARCHITECTURE 13.3）。
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("数据库操作失败：{0}")]
    Storage(String),

    #[error("凭据管理器操作失败：{0}")]
    Keyring(String),

    #[error("内部错误：{0}")]
    Internal(String),

    #[error(transparent)]
    Api(#[from] ApiError),
}

impl From<AppError> for ApiError {
    fn from(err: AppError) -> Self {
        match err {
            AppError::Api(api) => api,
            AppError::Storage(msg) => ApiError::with_message(
                ErrorCode::Internal,
                format!("数据库操作失败：{msg}"),
            ),
            AppError::Keyring(msg) => ApiError::with_message(
                ErrorCode::KeyringError,
                format!("凭据管理器操作失败：{msg}"),
            ),
            AppError::Internal(msg) => ApiError::with_message(ErrorCode::Internal, msg),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_in_screaming_snake_case() {
        let value = serde_json::to_value(ApiError::new(ErrorCode::NetworkUnavailable)).unwrap();
        assert_eq!(value["code"], "NETWORK_UNAVAILABLE");
        assert_eq!(value["retryable"], true);
        assert!(value["message"].as_str().unwrap().contains("网络"));
        assert!(
            value.get("details").is_none(),
            "details 为空时不应出现在载荷中"
        );
    }

    #[test]
    fn code_display_matches_serialization() {
        for code in ErrorCode::ALL {
            let serialized = serde_json::to_value(code).unwrap();
            assert_eq!(
                code.to_string(),
                serialized.as_str().unwrap(),
                "Display 与序列化结果必须一致"
            );
        }
    }

    #[test]
    fn every_code_has_message() {
        for code in ErrorCode::ALL {
            assert!(
                !code.default_message().trim().is_empty(),
                "{code} 缺少用户可读提示"
            );
        }
    }

    #[test]
    fn retryable_only_for_transient_failures() {
        assert!(ErrorCode::NetworkUnavailable.default_retryable());
        assert!(ErrorCode::AiTimeout.default_retryable());
        assert!(!ErrorCode::ExamSubmitted.default_retryable());
        assert!(!ErrorCode::InvalidValue.default_retryable());
    }

    #[test]
    fn app_error_maps_to_api_error() {
        let mapped: ApiError = AppError::Keyring("写入失败".into()).into();
        assert_eq!(mapped.code, ErrorCode::KeyringError);

        let passthrough: ApiError = AppError::Api(ApiError::new(ErrorCode::NotJudged)).into();
        assert_eq!(passthrough.code, ErrorCode::NotJudged);
    }
}
