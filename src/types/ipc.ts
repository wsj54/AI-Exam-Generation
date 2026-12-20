/**
 * IPC 契约类型（与后端 `src-tauri/src/ipc/dto.rs`、`error.rs` 一一对应）。
 *
 * 约定（DEC-017）：字段统一 snake_case，两端手工保持一致，不做自动转换；
 * 变更时必须同时更新后端 DTO、本文件与 ARCHITECTURE 第 7 章接口表。
 */

/** 对外错误码，与后端 `ErrorCode` 序列化结果一致（ARCHITECTURE 7.5）。 */
export const ERROR_CODES = [
  "NETWORK_UNAVAILABLE",
  "NO_MODEL_BOUND",
  "AI_TIMEOUT",
  "AI_EMPTY_RESPONSE",
  "AI_HTTP_ERROR",
  "AI_INVALID_JSON",
  "STRUCTURE_INVALID",
  "OUT_OF_SCOPE_TYPE",
  "RESOURCE_MISSING",
  "SESSION_NOT_FOUND",
  "EXAM_SUBMITTED",
  "INVALID_STATE",
  "NOT_PENDING",
  "NOT_JUDGED",
  "DRAFT_EXISTS",
  "NO_DRAFT",
  "NOT_SUBMITTED",
  "INVALID_SCORE",
  "INVALID_QUESTION",
  "PAPER_NOT_FOUND",
  "EXAM_NOT_FOUND",
  "CONFIG_NOT_FOUND",
  "INVALID_CONFIG",
  "INVALID_VALUE",
  "KEYRING_ERROR",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 统一错误结构（DEC-019）。 */
export interface ApiError {
  code: ErrorCode;
  /** 用户可读提示，可直接展示 */
  message: string;
  details?: unknown;
  retryable: boolean;
}

/** 长任务类型。 */
export type TaskKind = "generation" | "grading" | "chat";

/** 长任务句柄（DEC-018）。 */
export interface TaskHandle {
  task_id: string;
  kind: TaskKind;
}

/** 试卷库列表项（API-005）。 */
export interface PaperSummary {
  id: string;
  name: string;
  stage: string;
  subject: string;
  difficulty: string;
  total_score: number;
  duration_minutes: number;
  /** 是否存在未完成作答 */
  has_draft: boolean;
  updated_at: string;
}

/** 答卷状态（ENT-02 状态机）。 */
export type ExamStatus = "answering" | "submitted" | "grading" | "pending" | "graded";

/** 作答会话（API-008/009/010）。 */
export interface ExamSession {
  exam_id: string;
  paper_id: string;
  status: ExamStatus;
  deadline_at: string;
  answers: Record<string, unknown>;
  listen_usage: Record<string, number>;
  remaining_seconds: number;
  /** 缺失的本机资源路径（BR-024） */
  missing_resources?: string[];
}

/* ------------------------------------------------------------------ */
/* 试卷内容结构（DEC-007）与试卷库 / 答卷 DTO                             */
/* ------------------------------------------------------------------ */

export type QuestionType =
  | "single_choice"
  | "fill_in_blank"
  | "short_answer"
  | "essay";

export interface FrameworkSection {
  section: string;
  type: QuestionType;
  count: number;
  score_per_question: number;
}

export interface MediaRef {
  kind: "image" | "audio";
  path: string;
  note?: string;
}

/** 题目预览：不含 answer 与 criteria（DEC-005）。 */
export interface QuestionPreview {
  id: string;
  type: QuestionType;
  score: number;
  stem: string;
  options?: string[];
  media?: MediaRef | null;
}

export interface PaperContentPreview {
  framework: FrameworkSection[];
  questions: QuestionPreview[];
}

/** 试卷详情（API-006）。 */
export interface PaperDetail {
  id: string;
  name: string;
  stage: string;
  subject: string;
  difficulty: string;
  total_score: number;
  duration_minutes: number;
  listen_max_plays: number | null;
  content: PaperContentPreview;
  has_draft: boolean;
  created_at: string;
  updated_at: string;
  missing_resources?: string[];
}

/** 历次答卷摘要（API-007b）。 */
export interface ExamSummary {
  id: string;
  paper_id: string;
  status: ExamStatus;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
  total_score: number | null;
}

/** 答卷详情（API-007c）。 */
export interface ExamDetail {
  id: string;
  paper_id: string;
  paper_name: string;
  status: ExamStatus;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
  answers: Record<string, unknown>;
  listen_usage: Record<string, number>;
  total_score: number | null;
  items: GradingItem[];
}

/** 草稿保存回执（API-009）。 */
export interface DraftSaved {
  saved_at: string;
}

/** 单题改分记录（ENT-03）。 */
export interface ScoreAdjustment {
  old_score: number;
  new_score: number;
  /** manual：用户直接指定；ai_regrade：AI 按说明重判 */
  method: string;
  reason: string;
  created_at: string;
}

/** 判分结果项（API-013/014）。 */
export interface GradingItem {
  question_id: string;
  score: number;
  max_score: number;
  standard_answer: string;
  reasoning: string;
  adjustments: ScoreAdjustment[];
}

/* ------------------------------------------------------------------ */
/* 设置（API-017 / 018 / 019）                                          */
/* ------------------------------------------------------------------ */

/** 用途绑定：聊天 / 出卷（含核验）/ 判分。 */
export type ModelPurpose = "chat" | "generation" | "grading";

/** 对前端可见的模型配置（不含密钥）。 */
export interface ModelConfig {
  id: string;
  name: string;
  base_url: string;
  model: string;
  purposes: ModelPurpose[];
  created_at: string;
  updated_at: string;
}

/** 新增/编辑入参；编辑时 `api_key` 留空表示不改密钥。 */
export interface ModelConfigInput {
  id?: string | null;
  name: string;
  base_url: string;
  model: string;
  purposes: ModelPurpose[];
  api_key?: string | null;
}

/** 全局设置。 */
export interface AppSettings {
  image_max_width: number;
  listen_default_plays: number;
}

/** 设置页快照。 */
export interface SettingsSnapshot {
  model_configs: ModelConfig[];
  settings: AppSettings;
}

/** 通用成功响应。 */
export interface OkResponse {
  ok: boolean;
}

/** 判分任务提交结果：`task_id` 为空表示只转为待判分（稍后补算）。 */
export interface GradingStartResult {
  task_id?: string;
  status: ExamStatus;
}

/* ------------------------------------------------------------------ */
/* 出卷（API-001～004，AI-302 / AI-305）                                */
/* ------------------------------------------------------------------ */

export interface SectionSpec {
  type: string;
  count: number;
  score_per_question: number;
}

export interface GenerationStartInput {
  stage?: string | null;
  subject?: string | null;
  total_score?: number | null;
  duration_minutes?: number | null;
  difficulty?: string | null;
  sections?: SectionSpec[] | null;
  has_listening?: boolean | null;
  listen_max_plays?: number | null;
}

export interface GenerationStartResult {
  session_id?: string;
  task_id?: string;
  missing_fields: string[];
}

export interface GenerationParamsView {
  stage: string;
  subject: string;
  total_score: number;
  duration_minutes: number;
  difficulty: string;
  sections: SectionSpec[];
  has_listening: boolean;
  listen_max_plays: number | null;
}

export interface VerifyIssue {
  question_id: string;
  issue_type: string;
  description: string;
}

export interface GenerationProgressInfo {
  stage: string;
  round: number | null;
  message: string;
}

export interface GenerationSessionView {
  session_id: string;
  status: string;
  params: GenerationParamsView;
  framework: FrameworkSection[] | null;
  paper_id: string | null;
  verify_issues: VerifyIssue[];
  error_message: string | null;
  last_progress: GenerationProgressInfo | null;
}

export interface GenerationTaskAck {
  task_id: string;
}

/* ------------------------------------------------------------------ */
/* AI 对话（API-015/016，AI-601）                                       */
/* ------------------------------------------------------------------ */

export interface ChatMessageView {
  id: string;
  paper_id: string;
  role: "user" | "assistant" | string;
  content: string;
  context_attached: boolean;
  created_at: string;
}

export interface ChatContextView {
  paper_id: string;
  /** restricted：作答中/待判分（护栏生效）；free：判分结束后可自由讨论 */
  phase: "restricted" | "free" | string;
  messages: ChatMessageView[];
}

export interface ChatSendResult {
  task_id: string;
  user_message_id: string;
}
