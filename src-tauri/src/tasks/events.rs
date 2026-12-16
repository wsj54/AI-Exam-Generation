//! 进度与结果事件名（ARCHITECTURE 7.1.3）。领域模块只依赖事件名与载荷结构，不关心传输。

use crate::ipc::TaskKind;

pub const GENERATION_PROGRESS: &str = "generation.progress";
pub const GENERATION_FINISHED: &str = "generation.finished";
pub const GENERATION_FAILED: &str = "generation.failed";
pub const GRADING_PROGRESS: &str = "grading.progress";
pub const GRADING_FINISHED: &str = "grading.finished";
pub const CHAT_REPLY: &str = "chat.reply";
pub const EXAM_TIMEUP: &str = "exam.timeup";

/// 长任务按类型选择进度事件名。
pub fn progress_event(kind: TaskKind) -> &'static str {
    match kind {
        TaskKind::Generation => GENERATION_PROGRESS,
        TaskKind::Grading => GRADING_PROGRESS,
        TaskKind::Chat => CHAT_REPLY,
    }
}

/// 完成事件名。
pub fn finished_event(kind: TaskKind) -> &'static str {
    match kind {
        TaskKind::Generation => GENERATION_FINISHED,
        TaskKind::Grading => GRADING_FINISHED,
        // 对话为一次性回复，完成即回复本身
        TaskKind::Chat => CHAT_REPLY,
    }
}

/// 失败事件名。
pub fn failed_event(kind: TaskKind) -> &'static str {
    match kind {
        TaskKind::Generation => GENERATION_FAILED,
        TaskKind::Grading => GRADING_FINISHED,
        TaskKind::Chat => CHAT_REPLY,
    }
}

/// 帮助类：判断某事件名是否为本模块登记的进度事件（供测试与日志使用）。
pub fn is_progress_event(name: &str) -> bool {
    matches!(name, GENERATION_PROGRESS | GRADING_PROGRESS | CHAT_REPLY)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_kind_maps_to_registered_event() {
        for kind in [TaskKind::Generation, TaskKind::Grading, TaskKind::Chat] {
            let name = progress_event(kind);
            assert!(is_progress_event(name), "{name} 未登记为进度事件");
        }
    }

    #[test]
    fn event_names_match_architecture() {
        assert_eq!(progress_event(TaskKind::Generation), "generation.progress");
        assert_eq!(progress_event(TaskKind::Grading), "grading.progress");
        assert_eq!(progress_event(TaskKind::Chat), "chat.reply");
        assert_eq!(GENERATION_FINISHED, "generation.finished");
        assert_eq!(EXAM_TIMEUP, "exam.timeup");
    }
}
