//! 固定话术（ADJ-002 口径）：由产品定义与版本管理，不散落在业务逻辑里。

/// 作答期间越界请求的统一拒绝话术（BR-007）。
pub const OUT_OF_SCOPE_REPLY: &str =
    "作答期间我不能提供答案或解题思路，请先独立思考。如有需要，我可以解释题意或相关概念。";

/// 题面询问：无错结论（DC-007 二选一）。
pub const QUESTION_NO_ERROR_REPLY: &str = "该题题目没有错误。";

/// 题面询问：有错结论（DC-007 二选一，不附加判定依据）。
pub const QUESTION_ERROR_REPLY: &str = "该题题目确实存在问题，请向监考老师反馈。";

/// 闲聊时的专注提醒。
pub const FOCUS_REMINDER_REPLY: &str = "现在是作答时间，请专注做题，完成后再与我讨论。";
