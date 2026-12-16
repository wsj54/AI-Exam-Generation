//! 本机资源引用解析：图片与音频以本机路径引用，不复制、不入库（BR-024）。

use std::path::{Path, PathBuf};

use crate::ipc::{ApiError, AppError, ErrorCode};

/// 判断资源引用是否指向存在的文件。
pub fn exists(raw: &str) -> bool {
    Path::new(raw).is_file()
}

/// 解析资源引用；文件不存在时返回 `RESOURCE_MISSING`，由界面只提示该题（BR-024）。
pub fn resolve_path(raw: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(raw);
    if path.is_file() {
        return Ok(path);
    }
    Err(AppError::Api(
        ApiError::with_message(
            ErrorCode::ResourceMissing,
            format!("资源文件不存在：{raw}"),
        )
        .with_details(serde_json::json!({ "path": raw })),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_resource_maps_to_resource_missing() {
        let err = resolve_path("Z:/definitely/not/here.png").expect_err("不存在的路径应报错");
        let api: ApiError = err.into();
        assert_eq!(api.code, ErrorCode::ResourceMissing);
        assert!(!api.retryable, "资源缺失不是可重试错误");
    }

    #[test]
    fn existing_file_is_resolved() {
        let dir = std::env::temp_dir().join(format!("ai-exam-res-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("audio.mp3");
        std::fs::write(&file, b"fake").unwrap();

        assert!(exists(file.to_str().unwrap()));
        assert_eq!(resolve_path(file.to_str().unwrap()).unwrap(), file);
    }
}
