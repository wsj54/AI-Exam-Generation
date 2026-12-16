//! MOD-10 后台长任务与进度事件。
//!
//! 规则：tasks 不依赖任何 domain 模块（DR-04/R-04），领域模块以闭包提交任务；
//! 只有本模块向前端推送进度与结果事件。

pub mod events;
pub mod runner;

pub use runner::{Progress, TaskRunner};
