-- 初始迁移 v1：8 张核心表（ARCHITECTURE 6.2）
-- 试卷内容以 JSON 文本存储（CON-008），题目不拆表。

CREATE TABLE paper (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    stage             TEXT NOT NULL,
    subject           TEXT NOT NULL,
    difficulty        TEXT NOT NULL,
    total_score       INTEGER NOT NULL,
    duration_minutes  INTEGER NOT NULL,
    listen_max_plays  INTEGER,
    content_json      TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
);
CREATE INDEX idx_paper_stage_subject ON paper (stage, subject);
CREATE INDEX idx_paper_created_at ON paper (created_at);

-- 答卷：草稿即 status='answering' 的同一行（DEC-014）
CREATE TABLE exam_record (
    id                 TEXT PRIMARY KEY,
    paper_id           TEXT NOT NULL REFERENCES paper (id) ON DELETE CASCADE,
    status             TEXT NOT NULL CHECK (status IN ('answering', 'submitted', 'grading', 'pending', 'graded')),
    started_at         TEXT NOT NULL,
    deadline_at        TEXT NOT NULL,
    submitted_at       TEXT,
    answers_json       TEXT NOT NULL DEFAULT '{}',
    listen_usage_json  TEXT NOT NULL DEFAULT '{}',
    total_score        REAL,
    grading_json       TEXT
);
CREATE INDEX idx_exam_record_paper_status ON exam_record (paper_id, status);
CREATE INDEX idx_exam_record_status ON exam_record (status);

-- 改分记录：只增不改（BR-010）
CREATE TABLE score_change (
    id           TEXT PRIMARY KEY,
    exam_id      TEXT NOT NULL REFERENCES exam_record (id) ON DELETE CASCADE,
    question_id  TEXT NOT NULL,
    old_score    REAL NOT NULL,
    new_score    REAL NOT NULL,
    method       TEXT NOT NULL CHECK (method IN ('manual', 'ai_regrade')),
    reason       TEXT,
    created_at   TEXT NOT NULL
);
CREATE INDEX idx_score_change_exam_question ON score_change (exam_id, question_id);

-- 对话消息：按试卷归集；附带界面内容不落盘为可见消息（BR-021/023）
CREATE TABLE chat_message (
    id                TEXT PRIMARY KEY,
    paper_id          TEXT NOT NULL REFERENCES paper (id) ON DELETE CASCADE,
    role              TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content           TEXT NOT NULL,
    context_attached  INTEGER NOT NULL DEFAULT 0,
    created_at        TEXT NOT NULL
);
CREATE INDEX idx_chat_message_paper_created ON chat_message (paper_id, created_at);

-- 模型配置：key_ref 仅引用名，密钥本体在 Windows 凭据管理器（DC-010）
CREATE TABLE model_config (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    base_url       TEXT NOT NULL,
    model          TEXT NOT NULL,
    purposes_json  TEXT NOT NULL DEFAULT '[]',
    key_ref        TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

CREATE TABLE app_setting (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
);

-- 后台任务：重启后用于识别中断任务（DEC-018）
CREATE TABLE task (
    id             TEXT PRIMARY KEY,
    "type"         TEXT NOT NULL,
    status         TEXT NOT NULL,
    progress_json  TEXT,
    payload_json   TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
CREATE INDEX idx_task_status ON task (status);

-- 出卷会话：支撑中断继续或放弃（DEC-016）
CREATE TABLE generation_session (
    id              TEXT PRIMARY KEY,
    status          TEXT NOT NULL,
    params_json     TEXT NOT NULL,
    framework_json  TEXT,
    partial_json    TEXT,
    paper_id        TEXT REFERENCES paper (id) ON DELETE SET NULL
);
CREATE INDEX idx_generation_session_status ON generation_session (status);
