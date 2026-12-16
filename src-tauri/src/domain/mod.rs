//! 领域模块（MOD-01～06），承载业务规则。
//!
//! 规则：领域模块之间不互相调用（DR-03/R-02），共享数据经 storage 读取；
//! 每个子模块由对应开发板块的任务实现。

pub mod chat;
pub mod exam;
pub mod generation;
pub mod grading;
pub mod library;
pub mod settings;
