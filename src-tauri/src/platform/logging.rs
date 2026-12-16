//! 元数据日志（DEC-024）：按日期滚动、密钥脱敏、错误摘要 ≤200 字、保留 7 天。
//!
//! 只记录时间、模块、事件与结果，**不记录**提示词全文、作答原文与对话内容。

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::ipc::AppError;

pub const LOG_PREFIX: &str = "app-";
pub const LOG_SUFFIX: &str = ".log";
/// 单条消息的最大字符数（DEC-024）
pub const MESSAGE_MAX_CHARS: usize = 200;
/// 日志保留天数（ARCH 10.3）
pub const KEEP_DAYS: i64 = 7;

struct OpenLog {
    date: String,
    file: File,
}

/// 日志写入器。多线程共享，按天自动切换文件。
pub struct Logger {
    dir: PathBuf,
    state: Mutex<Option<OpenLog>>,
}

static GLOBAL: OnceLock<Logger> = OnceLock::new();

impl Logger {
    pub fn new(dir: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(dir)
            .map_err(|e| AppError::Storage(format!("创建日志目录失败：{e}")))?;
        Ok(Self {
            dir: dir.to_path_buf(),
            state: Mutex::new(None),
        })
    }

    pub fn info(&self, module: &str, message: &str) {
        let _ = self.write("INFO", module, message);
    }

    pub fn warn(&self, module: &str, message: &str) {
        let _ = self.write("WARN", module, message);
    }

    pub fn error(&self, module: &str, message: &str) {
        let _ = self.write("ERROR", module, message);
    }

    fn write(&self, level: &str, module: &str, message: &str) -> Result<(), AppError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| AppError::Storage(format!("系统时间异常：{e}")))?;
        let days = (now.as_secs() / 86_400) as i64;
        let date = date_from_days(days);
        let time = clock_from_seconds(now.as_secs() % 86_400);

        let line = format!(
            "{date} {time}Z {level} [{module}] {}\n",
            sanitize(message)
        );

        let mut guard = self
            .state
            .lock()
            .map_err(|_| AppError::Storage("日志锁已失效".into()))?;

        let needs_rotate = guard
            .as_ref()
            .map(|open| open.date != date)
            .unwrap_or(true);
        if needs_rotate {
            let path = self.dir.join(format!("{LOG_PREFIX}{date}{LOG_SUFFIX}"));
            let file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .map_err(|e| AppError::Storage(format!("打开日志文件失败：{e}")))?;
            *guard = Some(OpenLog { date, file });
        }

        if let Some(open) = guard.as_mut() {
            open.file
                .write_all(line.as_bytes())
                .map_err(|e| AppError::Storage(format!("写入日志失败：{e}")))?;
            let _ = open.file.flush();
        }

        Ok(())
    }
}

/// 初始化全局日志器；重复调用返回已有实例。
pub fn init(dir: &Path) -> Result<&'static Logger, AppError> {
    if let Some(logger) = GLOBAL.get() {
        return Ok(logger);
    }
    let logger = Logger::new(dir)?;
    // 并发初始化时以先写入者为准
    Ok(GLOBAL.get_or_init(|| logger))
}

/// 取全局日志器；未初始化时返回 `None`（调用方降级为 stderr）。
pub fn global() -> Option<&'static Logger> {
    GLOBAL.get()
}

/// 清理超过保留期的日志文件，返回被删除的文件。
pub fn cleanup_expired(dir: &Path, keep_days: i64) -> Result<Vec<PathBuf>, AppError> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| AppError::Storage(format!("系统时间异常：{e}")))?
        .as_secs();
    let cutoff = date_from_days((elapsed / 86_400) as i64 - keep_days);

    let mut removed = Vec::new();
    for entry in fs::read_dir(dir)
        .map_err(|e| AppError::Storage(format!("读取日志目录失败：{e}")))?
    {
        let entry = entry.map_err(|e| AppError::Storage(format!("读取日志条目失败：{e}")))?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(date) = name
            .strip_prefix(LOG_PREFIX)
            .and_then(|rest| rest.strip_suffix(LOG_SUFFIX))
        else {
            continue;
        };
        // ISO 日期同长度，可直接按字符串比较新旧
        if date.len() == 10 && date < cutoff.as_str() {
            fs::remove_file(&path)
                .map_err(|e| AppError::Storage(format!("删除过期日志失败：{e}")))?;
            removed.push(path);
        }
    }
    Ok(removed)
}

/// 日志脱敏：`sk-` 密钥与 `Bearer` 令牌替换为 `***`，并截断到 200 字符。
pub fn sanitize(input: &str) -> String {
    let redacted = redact_sk(&redact_bearer(input));
    truncate(&redacted, MESSAGE_MAX_CHARS)
}

fn is_secret_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/')
}

fn redact_bearer(input: &str) -> String {
    const KEYWORD: &str = "bearer";
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < chars.len() {
        let end = i + KEYWORD.len();
        let matches_keyword = end < chars.len()
            && chars[i..end]
                .iter()
                .map(|c| c.to_ascii_lowercase())
                .eq(KEYWORD.chars())
            && chars[end] == ' ';

        if matches_keyword {
            out.extend(&chars[i..end]);
            out.push(' ');
            let mut j = end + 1;
            while j < chars.len() && is_secret_char(chars[j]) {
                j += 1;
            }
            out.push_str("***");
            i = j;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn redact_sk(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < chars.len() {
        let is_sk = i + 2 < chars.len()
            && chars[i] == 's'
            && chars[i + 1] == 'k'
            && chars[i + 2] == '-';
        if is_sk {
            out.push_str("***");
            i += 3;
            while i < chars.len() && is_secret_char(chars[i]) {
                i += 1;
            }
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn truncate(input: &str, max_chars: usize) -> String {
    if input.chars().count() <= max_chars {
        return input.to_string();
    }
    let mut truncated: String = input.chars().take(max_chars.saturating_sub(1)).collect();
    truncated.push('…');
    truncated
}

/// 由 Unix 天数得到 `YYYY-MM-DD`（公历换算，避免引入日期库）。
fn date_from_days(days: i64) -> String {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    if month <= 2 {
        year += 1;
    }
    format!("{year:04}-{month:02}-{day:02}")
}

fn clock_from_seconds(seconds: u64) -> String {
    let h = seconds / 3_600;
    let m = (seconds % 3_600) / 60;
    let s = seconds % 60;
    format!("{h:02}:{m:02}:{s:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_log_dir(case: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ai-exam-log-{}-{case}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_redacts_sk_and_bearer() {
        let raw = "请求失败 Authorization: Bearer abc123XYZ key=sk-live-9f8e7d6c5b4a";
        let clean = sanitize(raw);

        assert!(!clean.contains("sk-live"), "sk- 密钥必须脱敏：{clean}");
        assert!(!clean.contains("abc123XYZ"), "Bearer 令牌必须脱敏：{clean}");
        assert!(clean.contains("***"));
    }

    #[test]
    fn sanitize_truncates_long_messages() {
        let raw = "错".repeat(500);
        let clean = sanitize(&raw);
        assert_eq!(clean.chars().count(), MESSAGE_MAX_CHARS);
        assert!(clean.ends_with('…'));
    }

    #[test]
    fn writes_daily_file_without_secret() {
        let dir = temp_log_dir("write");
        let logger = Logger::new(&dir).unwrap();
        logger.info("generation", "开始出卷 task=1");
        logger.error("ai", "调用失败 key=sk-should-not-leak");

        let files: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .collect();
        assert_eq!(files.len(), 1, "同一天只应有一个日志文件");

        let content = fs::read_to_string(&files[0]).unwrap();
        assert!(content.contains("[generation]"));
        assert!(content.contains("ERROR"));
        assert!(!content.contains("sk-should-not-leak"), "日志不得含密钥");
    }

    #[test]
    fn cleanup_removes_only_expired_files() {
        let dir = temp_log_dir("cleanup");
        let old = dir.join(format!("{LOG_PREFIX}2020-01-01{LOG_SUFFIX}"));
        let today = dir.join(format!(
            "{LOG_PREFIX}{}{LOG_SUFFIX}",
            date_from_days(
                (SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_secs()
                    / 86_400) as i64
            )
        ));
        fs::write(&old, "old").unwrap();
        fs::write(&today, "today").unwrap();

        let removed = cleanup_expired(&dir, KEEP_DAYS).unwrap();

        assert_eq!(removed.len(), 1);
        assert!(!old.exists(), "超过 7 天的日志应被删除");
        assert!(today.exists(), "当天日志必须保留");
    }

    #[test]
    fn date_conversion_matches_known_dates() {
        assert_eq!(date_from_days(0), "1970-01-01");
        assert_eq!(date_from_days(20_803), "2026-12-16");
    }
}
