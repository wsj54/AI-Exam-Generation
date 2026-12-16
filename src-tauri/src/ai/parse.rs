//! 响应解析与错误分类（DC-001 / DC-002 / DC-008）。
//!
//! 只取 `choices[0].message.content` 作为正文；`reasoning_content` 一律不读取（DC-008）。
//! 结构可靠性由本地校验保证，不依赖端点的 json_schema（DC-002）。

use serde::Deserialize;

use crate::ipc::{ApiError, ErrorCode};

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedCompletion {
    pub content: String,
    pub model: Option<String>,
    pub finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawResponse {
    #[serde(default)]
    choices: Vec<RawChoice>,
    #[serde(default)]
    model: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawChoice {
    #[serde(default)]
    message: Option<RawMessage>,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawMessage {
    #[serde(default)]
    content: Option<String>,
    // reasoning_content 故意不声明：serde 忽略未知字段，确保思考内容不进入正文
}

/// 非 2xx 状态分类：429 与 5xx 可重试，4xx 参数类错误不可重试。
pub fn status_error(status: u16, body_summary: &str) -> ApiError {
    let retryable = status == 429 || (500..600).contains(&status);
    ApiError::with_message(
        ErrorCode::AiHttpError,
        format!("模型服务返回 {status}：{}", summarize(body_summary)),
    )
    .with_retryable(retryable)
}

/// 解析响应正文；空正文与截断按 `AI_EMPTY_RESPONSE` 处理，不得写入空试卷或 0 分。
pub fn parse_completion_body(body: &str) -> Result<ParsedCompletion, ApiError> {
    let raw: RawResponse = serde_json::from_str(body).map_err(|e| {
        ApiError::with_message(
            ErrorCode::AiInvalidJson,
            format!("模型响应不是合法 JSON：{e}"),
        )
    })?;

    let choice = raw.choices.into_iter().next().ok_or_else(|| {
        ApiError::with_message(ErrorCode::AiInvalidJson, "模型响应缺少 choices")
    })?;

    let content = choice
        .message
        .and_then(|message| message.content)
        .unwrap_or_default();

    if content.trim().is_empty() {
        return Err(ApiError::with_message(
            ErrorCode::AiEmptyResponse,
            "模型返回内容为空",
        ));
    }

    if choice.finish_reason.as_deref() == Some("length") {
        return Err(ApiError::with_message(
            ErrorCode::AiEmptyResponse,
            "模型输出达到长度上限被截断",
        ));
    }

    Ok(ParsedCompletion {
        content,
        model: raw.model,
        finish_reason: choice.finish_reason,
    })
}

/// 截断响应体用于错误提示，避免把长正文带进界面与日志。
pub fn summarize(body: &str) -> String {
    let compact: String = body.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.chars().count() <= 120 {
        compact
    } else {
        let mut truncated: String = compact.chars().take(119).collect();
        truncated.push('…');
        truncated
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_content_and_ignores_reasoning() {
        let body = r#"{
            "model": "demo-model",
            "choices": [{
                "message": {
                    "content": "{\"ok\":true}",
                    "reasoning_content": "这是一段不该出现在结果里的思考过程"
                },
                "finish_reason": "stop"
            }]
        }"#;

        let parsed = parse_completion_body(body).unwrap();
        assert_eq!(parsed.content, "{\"ok\":true}");
        assert_eq!(parsed.model.as_deref(), Some("demo-model"));
        assert_eq!(parsed.finish_reason.as_deref(), Some("stop"));
        assert!(!parsed.content.contains("思考过程"), "思考字段不得混入正文");
    }

    #[test]
    fn empty_content_maps_to_empty_response() {
        let body = r#"{"choices":[{"message":{"content":""},"finish_reason":"stop"}]}"#;
        assert_eq!(
            parse_completion_body(body).unwrap_err().code,
            ErrorCode::AiEmptyResponse
        );
    }

    #[test]
    fn missing_message_maps_to_empty_response() {
        let body = r#"{"choices":[{"finish_reason":"stop"}]}"#;
        assert_eq!(
            parse_completion_body(body).unwrap_err().code,
            ErrorCode::AiEmptyResponse
        );
    }

    #[test]
    fn truncated_output_maps_to_empty_response() {
        let body = r#"{"choices":[{"message":{"content":"半截"},"finish_reason":"length"}]}"#;
        let err = parse_completion_body(body).unwrap_err();
        assert_eq!(err.code, ErrorCode::AiEmptyResponse);
        assert!(err.message.contains("截断"));
    }

    #[test]
    fn malformed_json_maps_to_invalid_json() {
        assert_eq!(
            parse_completion_body("not json").unwrap_err().code,
            ErrorCode::AiInvalidJson
        );
    }

    #[test]
    fn missing_choices_maps_to_invalid_json() {
        assert_eq!(
            parse_completion_body(r#"{"choices":[]}"#)
                .unwrap_err()
                .code,
            ErrorCode::AiInvalidJson
        );
    }

    #[test]
    fn status_retryability_matches_policy() {
        assert!(status_error(500, "boom").retryable);
        assert!(status_error(429, "rate limit").retryable);
        assert!(!status_error(400, "bad request").retryable);
        assert!(!status_error(401, "unauthorized").retryable);
        assert_eq!(status_error(500, "x").code, ErrorCode::AiHttpError);
    }

    #[test]
    fn summarize_limits_length() {
        let long = "错".repeat(300);
        assert_eq!(summarize(&long).chars().count(), 120);
    }
}
