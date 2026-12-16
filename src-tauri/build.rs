use std::path::Path;

/// 构建脚本：读取仓库根目录 VERSION 并注入 APP_VERSION 环境变量。
///
/// 版本号唯一来源是根目录 VERSION（AGENTS.md），不在代码与其他配置中写死。
fn main() {
    let version_file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../VERSION");
    println!("cargo:rerun-if-changed={}", version_file.display());

    let version = std::fs::read_to_string(&version_file)
        .map(|raw| raw.trim_start_matches('\u{feff}').trim().to_string())
        .unwrap_or_else(|err| {
            println!("cargo:warning=读取 VERSION 失败（{err}），回退为 0.0.0");
            "0.0.0".to_string()
        });

    println!("cargo:rustc-env=APP_VERSION={version}");

    tauri_build::build()
}
