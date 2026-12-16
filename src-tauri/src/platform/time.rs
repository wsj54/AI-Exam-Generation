//! 时间适配：统一使用 UTC 的 ISO 8601 字符串（`YYYY-MM-DDTHH:MM:SSZ`）与 Unix 秒互转。
//!
//! 规则：不引入额外日期库；系统时间读取只出现在本模块（DR-07）。

use std::time::{SystemTime, UNIX_EPOCH};

/// 当前 Unix 秒。
pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 由 Unix 天数得到 `YYYY-MM-DD`（公历换算）。
pub fn date_from_days(days: i64) -> String {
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

/// Unix 秒 → `YYYY-MM-DDTHH:MM:SSZ`。
pub fn to_iso(ts: i64) -> String {
    let days = ts.div_euclid(86_400);
    let secs = ts.rem_euclid(86_400);
    format!(
        "{}T{:02}:{:02}:{:02}Z",
        date_from_days(days),
        secs / 3_600,
        (secs % 3_600) / 60,
        secs % 60
    )
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `YYYY-MM-DDTHH:MM:SSZ` → Unix 秒；格式不符返回 `None`。
pub fn parse_iso(raw: &str) -> Option<i64> {
    let bytes = raw.as_bytes();
    if bytes.len() != 20
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes[10] != b'T'
        || bytes[13] != b':'
        || bytes[16] != b':'
        || bytes[19] != b'Z'
    {
        return None;
    }

    let num = |range: std::ops::Range<usize>| -> Option<i64> {
        raw.get(range)?.parse::<i64>().ok()
    };

    let year = num(0..4)?;
    let month = num(5..7)?;
    let day = num(8..10)?;
    let hour = num(11..13)?;
    let minute = num(14..16)?;
    let second = num(17..19)?;

    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 59
    {
        return None;
    }

    Some(days_from_civil(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second)
}

/// 在 ISO 时间上加秒数。
pub fn add_seconds(iso: &str, seconds: i64) -> Option<String> {
    parse_iso(iso).map(|ts| to_iso(ts + seconds))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_roundtrip() {
        let ts = 1_797_379_200; // 2026-12-16T00:00:00Z
        let iso = to_iso(ts);
        assert_eq!(iso, "2026-12-16T00:00:00Z");
        assert_eq!(parse_iso(&iso), Some(ts));
    }

    #[test]
    fn add_seconds_crosses_day() {
        assert_eq!(
            add_seconds("2026-12-16T23:50:00Z", 1_200).as_deref(),
            Some("2026-12-17T00:10:00Z")
        );
    }

    #[test]
    fn invalid_iso_is_rejected() {
        assert!(parse_iso("2026-12-16 10:00:00").is_none());
        assert!(parse_iso("not-a-date").is_none());
        assert!(parse_iso("2026-13-01T00:00:00Z").is_none());
    }
}
