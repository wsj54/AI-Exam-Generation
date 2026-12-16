use std::path::{Path, PathBuf};

/// 应用版本号：唯一来源是仓库根目录 VERSION，由 build.rs 在构建期注入。
pub const APP_VERSION: &str = env!("APP_VERSION");

/// 正式数据目录名（位于用户 AppData 下）。
pub const APP_DIR_NAME: &str = "ai-exam-generation";

/// 开发数据目录名：与正式库隔离，避免开发数据污染用户试卷（ARCH 13.4）。
pub const APP_DIR_NAME_DEV: &str = "ai-exam-generation-dev";

pub fn app_version() -> &'static str {
    APP_VERSION
}

/// 按运行形态返回数据目录名。
pub fn app_dir_name(is_dev: bool) -> &'static str {
    if is_dev {
        APP_DIR_NAME_DEV
    } else {
        APP_DIR_NAME
    }
}

/// 在给定基目录（通常是系统 AppData 目录）下解析应用数据目录。
pub fn resolve_data_dir(base: &Path, is_dev: bool) -> PathBuf {
    base.join(app_dir_name(is_dev))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dev_and_prod_dirs_are_distinct() {
        assert_ne!(app_dir_name(true), app_dir_name(false));
        assert_eq!(app_dir_name(false), APP_DIR_NAME);
        assert_eq!(app_dir_name(true), APP_DIR_NAME_DEV);
    }

    #[test]
    fn resolve_data_dir_joins_under_base() {
        let base = Path::new("C:/Users/demo/AppData/Roaming");
        assert_eq!(
            resolve_data_dir(base, false),
            base.join(APP_DIR_NAME),
            "正式数据目录应挂在基目录下"
        );
        assert_eq!(
            resolve_data_dir(base, true),
            base.join(APP_DIR_NAME_DEV),
            "开发数据目录应挂在基目录下且与正式目录不同"
        );
    }

    #[test]
    fn version_matches_version_file() {
        let file_version = include_str!("../../VERSION")
            .trim_start_matches('\u{feff}')
            .trim();
        assert_eq!(
            APP_VERSION, file_version,
            "二进制内版本号必须与根目录 VERSION 一致"
        );
    }
}
