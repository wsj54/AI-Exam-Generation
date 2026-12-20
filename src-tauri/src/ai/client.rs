//! 统一模型调用（MOD-07）：预算、温度、超时、重试、解析与错误分类。
//!
//! 规则：所有模型 HTTP 调用只出现在本模块（DR-06/R-03）；业务模块不得自行拼请求。
//! 密钥仅在内存中使用，不落盘、不进日志（DC-010 / DEC-024）。

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::budget::budget_for;
use super::parse::{parse_completion_body, status_error, ParsedCompletion};
use crate::domain::settings::{
    resolve_by_id, resolve_for_purpose, Purpose, ResolvedModelConfig,
};
use crate::ipc::{ApiError, ErrorCode};
use crate::platform::CredentialStore;
use crate::storage::Database;

/// 多轮对话历史中的一条消息。
#[derive(Debug, Clone)]
pub struct ChatTurn {
    pub role: String,
    pub content: String,
}

/// 一次调用请求。`max_tokens` / `temperature` 为空时按用途默认值（ARCH 8.2）。
#[derive(Debug, Clone)]
pub struct CompletionRequest {
    pub system: Option<String>,
    pub user: String,
    /// 要求返回 JSON 对象（`response_format: json_object`，DC-002）
    pub json_object: bool,
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
    /// 多轮历史（不含本轮 user），用于对话场景
    pub history: Vec<ChatTurn>,
}

impl CompletionRequest {
    /// 结构化生成：要求模型返回 JSON 对象。
    pub fn json(system: impl Into<String>, user: impl Into<String>) -> Self {
        Self {
            system: Some(system.into()),
            user: user.into(),
            json_object: true,
            max_tokens: None,
            temperature: None,
            history: Vec::new(),
        }
    }

    /// 纯文本对话。
    pub fn text(user: impl Into<String>) -> Self {
        Self {
            system: None,
            user: user.into(),
            json_object: false,
            max_tokens: None,
            temperature: None,
            history: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Completion {
    pub content: String,
    pub model: String,
}

/// 适配层客户端，作为 Tauri 托管状态供领域模块调用。
#[derive(Clone)]
pub struct AiClient {
    http: reqwest::Client,
    db: Database,
    store: Arc<dyn CredentialStore>,
}

impl AiClient {
    pub fn new(db: Database, store: Arc<dyn CredentialStore>) -> Self {
        Self {
            http: reqwest::Client::new(),
            db,
            store,
        }
    }

    /// 发起一次结构化或文本调用；失败自动重试一次（BR-019 / BR-006）。
    pub async fn complete(
        &self,
        purpose: Purpose,
        request: CompletionRequest,
    ) -> Result<Completion, ApiError> {
        let resolved = resolve_for_purpose(&self.db, self.store.as_ref(), purpose)
            .map_err(ApiError::from)?;
        let budget = budget_for(purpose);
        let max_tokens = request.max_tokens.unwrap_or(budget.max_tokens);
        let temperature = request.temperature.unwrap_or(budget.temperature);
        let url = format!(
            "{}/chat/completions",
            resolved.config.base_url.trim_end_matches('/')
        );
        let body = build_body(&resolved.config.model, &request, max_tokens, temperature);

        let started = Instant::now();
        let mut attempt = 0u32;

        loop {
            attempt += 1;
            let outcome = self
                .send_once(&url, &resolved.api_key, &body, budget.timeout)
                .await;

            match outcome {
                Ok(parsed) => {
                    if request.json_object {
                        // 结构可靠性由本地校验兜底：这里只确认是合法 JSON（DC-002）
                        if serde_json::from_str::<Value>(&parsed.content).is_err() {
                            let err = ApiError::new(ErrorCode::AiInvalidJson);
                            if attempt < 2 {
                                log_call(purpose, &resolved.config.model, started, 0, attempt, false);
                                continue;
                            }
                            log_call(purpose, &resolved.config.model, started, 0, attempt, false);
                            return Err(err);
                        }
                    }
                    log_call(
                        purpose,
                        &resolved.config.model,
                        started,
                        parsed.content.chars().count(),
                        attempt,
                        true,
                    );
                    return Ok(Completion {
                        content: parsed.content,
                        model: parsed.model.unwrap_or_else(|| resolved.config.model.clone()),
                    });
                }
                Err(err) if err.retryable && attempt < 2 => {
                    log_call(purpose, &resolved.config.model, started, 0, attempt, false);
                }
                Err(err) => {
                    log_call(purpose, &resolved.config.model, started, 0, attempt, false);
                    return Err(err);
                }
            }
        }
    }

    /// 连通性探测：GET {base_url}/models，供设置页「测试连接」使用。
    pub async fn probe(&self, purpose: Purpose) -> Result<(), ApiError> {
        let resolved = resolve_for_purpose(&self.db, self.store.as_ref(), purpose)
            .map_err(ApiError::from)?;
        self.probe_resolved(&resolved).await
    }

    /// 按配置 id 探测连通性（不要求已绑定用途，设置页「测试连接」直接调用）。
    pub async fn probe_config(&self, config_id: &str) -> Result<(), ApiError> {
        let resolved =
            resolve_by_id(&self.db, self.store.as_ref(), config_id).map_err(ApiError::from)?;
        self.probe_resolved(&resolved).await
    }

    async fn probe_resolved(&self, resolved: &ResolvedModelConfig) -> Result<(), ApiError> {
        let url = format!("{}/models", resolved.config.base_url.trim_end_matches('/'));

        let response = self
            .http
            .get(url)
            .bearer_auth(&resolved.api_key)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(map_send_error)?;

        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        if (200..300).contains(&status) {
            return Ok(());
        }
        Err(status_error(status, &text))
    }

    async fn send_once(
        &self,
        url: &str,
        api_key: &str,
        body: &Value,
        timeout: Duration,
    ) -> Result<ParsedCompletion, ApiError> {
        let response = self
            .http
            .post(url)
            .bearer_auth(api_key)
            .timeout(timeout)
            .json(body)
            .send()
            .await
            .map_err(map_send_error)?;

        let status = response.status().as_u16();
        let text = response.text().await.map_err(|e| {
            ApiError::with_message(ErrorCode::AiHttpError, format!("读取模型响应失败：{e}"))
        })?;

        if !(200..300).contains(&status) {
            return Err(status_error(status, &text));
        }

        parse_completion_body(&text)
    }
}

fn build_body(
    model: &str,
    request: &CompletionRequest,
    max_tokens: u32,
    temperature: f32,
) -> Value {
    let mut messages = Vec::new();
    if let Some(system) = &request.system {
        messages.push(json!({ "role": "system", "content": system }));
    }
    for turn in &request.history {
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        messages.push(json!({ "role": role, "content": turn.content }));
    }
    messages.push(json!({ "role": "user", "content": request.user }));

    let mut body = json!({
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    });
    if request.json_object {
        body["response_format"] = json!({ "type": "json_object" });
    }
    body
}

/// 传输层错误分类：超时与连接失败可重试，其余按 HTTP 错误处理。
fn map_send_error(err: reqwest::Error) -> ApiError {
    map_error_flags(err.is_timeout(), err.is_connect(), err.to_string())
}

fn map_error_flags(is_timeout: bool, is_connect: bool, message: String) -> ApiError {
    if is_timeout {
        return ApiError::with_message(ErrorCode::AiTimeout, "模型响应超时");
    }
    if is_connect {
        return ApiError::with_message(
            ErrorCode::NetworkUnavailable,
            format!("无法连接模型服务：{}", super::parse::summarize(&message)),
        );
    }
    ApiError::with_message(
        ErrorCode::AiHttpError,
        format!("调用模型服务失败：{}", super::parse::summarize(&message)),
    )
}

fn log_call(
    purpose: Purpose,
    model: &str,
    started: Instant,
    content_chars: usize,
    attempt: u32,
    ok: bool,
) {
    if let Some(logger) = crate::platform::logging::global() {
        logger.info(
            "ai",
            &format!(
                "purpose={purpose:?} model={model} 耗时={}ms 正文字数={content_chars} attempt={attempt} ok={ok}",
                started.elapsed().as_millis()
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::ipc::AppError;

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

    /// 极简 HTTP 服务：按顺序回放给定响应，并记录收到的请求。
    fn spawn_mock(responses: Vec<(u16, String)>) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("绑定本地端口");
        let addr = listener.local_addr().expect("读取端口");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&requests);

        std::thread::spawn(move || {
            for (status, payload) in responses {
                let Ok((stream, _)) = listener.accept() else {
                    break;
                };
                let request = read_request(&stream);
                captured.lock().unwrap().push(request);
                write_response(stream, status, &payload);
            }
        });

        (format!("http://{addr}/v1"), requests)
    }

    fn read_request(stream: &TcpStream) -> String {
        let mut reader = BufReader::new(stream.try_clone().expect("复制连接"));
        let mut request = String::new();
        let mut content_length = 0usize;

        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                content_length = value.trim().parse().unwrap_or(0);
            }
            request.push_str(&line);
            if line == "\r\n" {
                break;
            }
        }

        if content_length > 0 {
            let mut body = vec![0u8; content_length];
            if reader.read_exact(&mut body).is_ok() {
                request.push_str(&String::from_utf8_lossy(&body));
            }
        }
        request
    }

    fn write_response(mut stream: TcpStream, status: u16, payload: &str) {
        let response = format!(
            "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
            payload.len()
        );
        let _ = stream.write_all(response.as_bytes());
        let _ = stream.flush();
    }

    fn ok_body(content: &str) -> String {
        json!({
            "model": "demo-model",
            "choices": [{ "message": { "content": content }, "finish_reason": "stop" }]
        })
        .to_string()
    }

    fn client_with(base_url: &str, purposes: Vec<Purpose>) -> (AiClient, Arc<FakeStore>) {
        let db = Database::open_in_memory().expect("内存库");
        let store = Arc::new(FakeStore::default());

        // 测试用 http://127.0.0.1 模拟端点，直接写库绕过「仅 HTTPS」的领域校验
        let key_ref = crate::platform::key_ref_for_model_config("test-config");
        store.set(&key_ref, "sk-test-key").expect("写入测试密钥");
        db.with_conn(|conn| {
            crate::storage::repositories::insert_model_config(
                conn,
                &crate::storage::repositories::ModelConfigRow {
                    id: "test-config".into(),
                    name: "测试配置".into(),
                    base_url: base_url.into(),
                    model: "demo-model".into(),
                    purposes_json: serde_json::to_string(&purposes).unwrap_or_else(|_| "[]".into()),
                    key_ref,
                    created_at: "0".into(),
                    updated_at: "0".into(),
                },
            )
        })
        .expect("写入测试配置");

        (AiClient::new(db, store.clone()), store)
    }

    fn block_on<F: std::future::Future>(future: F) -> F::Output {
        tauri::async_runtime::block_on(future)
    }

    #[test]
    fn completes_and_sends_json_object_request() {
        let (base_url, requests) = spawn_mock(vec![(200, ok_body(r#"{"questions":[]}"#))]);
        let (client, _) = client_with(&base_url, vec![Purpose::Generation]);

        let result = block_on(client.complete(
            Purpose::Generation,
            CompletionRequest::json("你是出题助手", "生成一道题"),
        ));
        let completion = result.expect("调用应成功");

        assert_eq!(completion.content, r#"{"questions":[]}"#);
        assert_eq!(completion.model, "demo-model");

        let request = requests.lock().unwrap().first().cloned().unwrap();
        assert!(request.contains("\"response_format\""), "应带 json_object");
        assert!(request.contains("json_object"));
        assert!(request.contains("max_tokens"));
        assert!(request.contains("Bearer sk-test-key"), "应携带密钥");
    }

    #[test]
    fn empty_content_retries_once_then_returns_empty_response() {
        let (base_url, requests) = spawn_mock(vec![
            (200, ok_body("")),
            (200, ok_body("")),
        ]);
        let (client, _) = client_with(&base_url, vec![Purpose::Grading]);

        let err = block_on(client.complete(Purpose::Grading, CompletionRequest::text("判分")))
            .expect_err("空响应必须失败");

        assert_eq!(err.code, ErrorCode::AiEmptyResponse);
        assert_eq!(requests.lock().unwrap().len(), 2, "应重试一次");
    }

    #[test]
    fn server_error_retries_then_succeeds() {
        let (base_url, requests) = spawn_mock(vec![
            (500, "{\"error\":\"boom\"}".to_string()),
            (200, ok_body("第二次成功")),
        ]);
        let (client, _) = client_with(&base_url, vec![Purpose::Chat]);

        let completion =
            block_on(client.complete(Purpose::Chat, CompletionRequest::text("你好")))
                .expect("重试后应成功");

        assert_eq!(completion.content, "第二次成功");
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[test]
    fn invalid_json_retries_once_then_fails() {
        let (base_url, requests) = spawn_mock(vec![
            (200, "not-json".to_string()),
            (200, "still-not-json".to_string()),
        ]);
        let (client, _) = client_with(&base_url, vec![Purpose::Generation]);

        let err = block_on(client.complete(
            Purpose::Generation,
            CompletionRequest::json("s", "u"),
        ))
        .expect_err("非法 JSON 必须失败");

        assert_eq!(err.code, ErrorCode::AiInvalidJson);
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[test]
    fn unbound_purpose_fails_without_any_request() {
        let (base_url, requests) = spawn_mock(vec![]);
        let (client, _) = client_with(&base_url, vec![Purpose::Chat]);

        let err = block_on(client.complete(Purpose::Grading, CompletionRequest::text("判分")))
            .expect_err("未绑定用途必须失败");

        assert_eq!(err.code, ErrorCode::NoModelBound);
        assert!(requests.lock().unwrap().is_empty(), "不得借用其他用途");
    }

    #[test]
    fn probe_config_rejects_unknown_config() {
        let (base_url, requests) = spawn_mock(vec![]);
        let (client, _) = client_with(&base_url, vec![Purpose::Chat]);

        let err = block_on(client.probe_config("missing-config")).expect_err("未知配置应报错");
        assert_eq!(err.code, ErrorCode::ConfigNotFound);
        assert!(requests.lock().unwrap().is_empty());
    }

    #[test]
    fn probe_config_works_without_purpose_binding() {
        let (base_url, requests) = spawn_mock(vec![(200, "{}".to_string())]);
        // 不绑定任何用途，模拟「刚新增但未绑定用途」的配置
        let (client, _) = client_with(&base_url, vec![]);

        block_on(client.probe_config("test-config")).expect("按配置 id 探测应成功");

        let request = requests.lock().unwrap().first().cloned().unwrap();
        assert!(request.starts_with("GET /v1/models"));
        assert!(request.contains("Bearer sk-test-key"));
    }

    #[test]
    fn probe_reports_success_and_failure() {
        let (base_url, _) = spawn_mock(vec![(200, "{}".to_string())]);
        let (client, _) = client_with(&base_url, vec![Purpose::Chat]);
        assert!(block_on(client.probe(Purpose::Chat)).is_ok());

        let (bad_url, _) = spawn_mock(vec![(401, "{\"error\":\"unauthorized\"}".to_string())]);
        let (bad_client, _) = client_with(&bad_url, vec![Purpose::Chat]);
        let err = block_on(bad_client.probe(Purpose::Chat)).expect_err("401 应失败");
        assert_eq!(err.code, ErrorCode::AiHttpError);
        assert!(!err.retryable);
    }

    #[test]
    fn transport_error_mapping() {
        let timeout = map_error_flags(true, false, "timed out".into());
        assert_eq!(timeout.code, ErrorCode::AiTimeout);
        assert!(timeout.retryable);

        let connect = map_error_flags(false, true, "connect refused".into());
        assert_eq!(connect.code, ErrorCode::NetworkUnavailable);
        assert!(connect.retryable);

        let other = map_error_flags(false, false, "decode".into());
        assert_eq!(other.code, ErrorCode::AiHttpError);
    }
}
