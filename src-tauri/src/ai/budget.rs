//! 模型调用的预算与温度（ARCHITECTURE 8.2）。
//!
//! 预算不足会导致整批空响应（DC-001），因此所有调用都必须经本模块取值，
//! 不允许各业务模块自行硬编码。

use std::time::Duration;

use crate::domain::settings::Purpose;

/// 出卷分段出题的输出预算（单大题）。
pub const GENERATION_MAX_TOKENS: u32 = 8000;
/// 框架生成预算；核验与单卷兜底由调用方按需覆盖。
pub const FRAMEWORK_MAX_TOKENS: u32 = 4000;
/// 判分预算（单题）。
pub const GRADING_MAX_TOKENS: u32 = 8000;
/// 对话预算。
pub const CHAT_MAX_TOKENS: u32 = 4000;

/// 核验阶段温度（出卷 0.7，核验 0.2，判分 0.0）。
pub const VERIFY_TEMPERATURE: f32 = 0.2;

#[derive(Debug, Clone, Copy)]
pub struct Budget {
    pub max_tokens: u32,
    pub temperature: f32,
    pub timeout: Duration,
}

/// 按用途取默认预算：出卷 600s / 判分 300s / 对话 120s。
pub fn budget_for(purpose: Purpose) -> Budget {
    match purpose {
        Purpose::Generation => Budget {
            max_tokens: GENERATION_MAX_TOKENS,
            temperature: 0.7,
            timeout: Duration::from_secs(600),
        },
        Purpose::Grading => Budget {
            max_tokens: GRADING_MAX_TOKENS,
            temperature: 0.0,
            timeout: Duration::from_secs(300),
        },
        Purpose::Chat => Budget {
            max_tokens: CHAT_MAX_TOKENS,
            temperature: 0.7,
            timeout: Duration::from_secs(120),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn budgets_match_architecture_table() {
        let generation = budget_for(Purpose::Generation);
        assert_eq!(generation.max_tokens, 8000);
        assert_eq!(generation.timeout.as_secs(), 600);
        assert!((generation.temperature - 0.7).abs() < f32::EPSILON);

        let grading = budget_for(Purpose::Grading);
        assert_eq!(grading.max_tokens, 8000);
        assert_eq!(grading.timeout.as_secs(), 300);
        assert_eq!(grading.temperature, 0.0, "判分必须 temperature=0（DC-006）");

        let chat = budget_for(Purpose::Chat);
        assert_eq!(chat.max_tokens, 4000);
        assert_eq!(chat.timeout.as_secs(), 120);
    }

    #[test]
    fn every_budget_meets_minimum() {
        for purpose in [Purpose::Generation, Purpose::Grading, Purpose::Chat] {
            assert!(budget_for(purpose).max_tokens >= 4000, "预算不得低于 4000");
        }
    }
}
