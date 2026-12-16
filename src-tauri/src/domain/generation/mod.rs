//! MOD-01 出卷与核验。
//!
//! - `paper`：试卷内容结构（`content_json` 契约）
//! - `validator`：结构校验与出卷参数归一化（DC-003 / DC-004）
//! - `session`：出卷会话持久化、定参归一化与视图（AI-302）
//! - `workflow`：框架生成、分段出题、核验修订与保存（AI-302 / AI-305）

pub mod paper;
pub mod session;
pub mod validator;
pub mod workflow;

pub use paper::{
    AnswerValue, FrameworkSection, MediaKind, MediaRef, PaperContent, Question, QuestionType,
};
pub use validator::{
    blank_count, normalize_params, structure_error, validate_paper, GenerationParams, Issue,
};
