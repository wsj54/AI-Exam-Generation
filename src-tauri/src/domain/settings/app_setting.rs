//! 全局设置（ENT-06）：图片显示上限与听力默认播放次数。

use serde::{Deserialize, Serialize};

use crate::ipc::{ApiError, AppError, ErrorCode};
use crate::storage::{repositories as repo, Database};

pub const KEY_IMAGE_MAX_WIDTH: &str = "image_max_width";
pub const KEY_LISTEN_DEFAULT_PLAYS: &str = "listen_default_plays";

/// 图片默认最大宽度（BR-013）。
pub const DEFAULT_IMAGE_MAX_WIDTH: u32 = 800;
/// 听力默认播放次数（BR-012）。
pub const DEFAULT_LISTEN_PLAYS: u32 = 2;

pub const MIN_IMAGE_MAX_WIDTH: u32 = 100;
pub const MAX_IMAGE_MAX_WIDTH: u32 = 2000;
pub const MIN_LISTEN_PLAYS: u32 = 1;
pub const MAX_LISTEN_PLAYS: u32 = 5;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppSettings {
    pub image_max_width: u32,
    pub listen_default_plays: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            image_max_width: DEFAULT_IMAGE_MAX_WIDTH,
            listen_default_plays: DEFAULT_LISTEN_PLAYS,
        }
    }
}

fn read_u32(db: &Database, key: &str, fallback: u32) -> Result<u32, AppError> {
    db.with_conn(|conn| repo::get_setting(conn, key)).map(|value| {
        value
            .and_then(|raw| raw.trim().parse::<u32>().ok())
            .unwrap_or(fallback)
    })
}

/// 读取全局设置；未设置或值非法时回落默认值。
pub fn load(db: &Database) -> Result<AppSettings, AppError> {
    Ok(AppSettings {
        image_max_width: read_u32(db, KEY_IMAGE_MAX_WIDTH, DEFAULT_IMAGE_MAX_WIDTH)?,
        listen_default_plays: read_u32(db, KEY_LISTEN_DEFAULT_PLAYS, DEFAULT_LISTEN_PLAYS)?,
    })
}

/// 保存全局设置；取值越界返回 `INVALID_VALUE`。
pub fn save(db: &Database, settings: &AppSettings) -> Result<(), AppError> {
    if !(MIN_IMAGE_MAX_WIDTH..=MAX_IMAGE_MAX_WIDTH).contains(&settings.image_max_width) {
        return Err(AppError::Api(ApiError::with_message(
            ErrorCode::InvalidValue,
            format!(
                "图片最大宽度需在 {MIN_IMAGE_MAX_WIDTH}～{MAX_IMAGE_MAX_WIDTH} 像素之间"
            ),
        )));
    }
    if !(MIN_LISTEN_PLAYS..=MAX_LISTEN_PLAYS).contains(&settings.listen_default_plays) {
        return Err(AppError::Api(ApiError::with_message(
            ErrorCode::InvalidValue,
            format!(
                "听力默认播放次数需在 {MIN_LISTEN_PLAYS}～{MAX_LISTEN_PLAYS} 次之间"
            ),
        )));
    }

    db.with_conn(|conn| {
        repo::upsert_setting(
            conn,
            KEY_IMAGE_MAX_WIDTH,
            &settings.image_max_width.to_string(),
        )?;
        repo::upsert_setting(
            conn,
            KEY_LISTEN_DEFAULT_PLAYS,
            &settings.listen_default_plays.to_string(),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_when_nothing_saved() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(load(&db).unwrap(), AppSettings::default());
    }

    #[test]
    fn save_and_load_roundtrip() {
        let db = Database::open_in_memory().unwrap();
        let settings = AppSettings {
            image_max_width: 960,
            listen_default_plays: 3,
        };

        save(&db, &settings).unwrap();
        assert_eq!(load(&db).unwrap(), settings);
    }

    #[test]
    fn out_of_range_is_rejected() {
        let db = Database::open_in_memory().unwrap();

        let too_small = AppSettings {
            image_max_width: 10,
            listen_default_plays: 2,
        };
        assert_eq!(
            save(&db, &too_small).unwrap_err().to_string().contains("100"),
            true
        );

        let too_many_plays = AppSettings {
            image_max_width: 800,
            listen_default_plays: 9,
        };
        assert_eq!(
            save(&db, &too_many_plays)
                .unwrap_err()
                .to_string()
                .contains("1～5"),
            true
        );
    }
}
