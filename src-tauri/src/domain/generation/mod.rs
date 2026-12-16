//! MOD-01 出卷与核验。
//!
//! - `paper`：试卷内容结构（`content_json` 契约）
//! - `validator`：结构校验与出卷参数归一化（DC-003 / DC-004）
//!
//! 编排与提示词由 AI-302 / AI-305 实现。

pub mod paper;
pub mod validator;

pub use paper::{
    AnswerValue, FrameworkSection, MediaKind, MediaRef, PaperContent, Question, QuestionType,
};
pub use validator::{
    blank_count, normalize_params, structure_error, validate_paper, GenerationParams, Issue,
};
