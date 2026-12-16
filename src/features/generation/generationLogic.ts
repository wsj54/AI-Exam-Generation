import type { FrameworkSection, GenerationStartInput, SectionSpec } from "@/types/ipc";

export interface SectionFormRow {
  type: string;
  count: string;
  score_per_question: string;
}

export interface GenerationFormState {
  stage: string;
  subject: string;
  total_score: string;
  duration_minutes: string;
  difficulty: string;
  sections: SectionFormRow[];
  has_listening: boolean;
  listen_max_plays: string;
}

export const QUESTION_TYPE_OPTIONS = [
  { value: "single_choice", label: "单选题" },
  { value: "fill_in_blank", label: "填空题" },
  { value: "short_answer", label: "简答题" },
  { value: "essay", label: "论述题" },
] as const;

/** 必要信息字段的中文名（BR-001 追问展示用）。 */
export const FIELD_LABELS: Record<string, string> = {
  stage: "学习阶段",
  subject: "科目",
  total_score: "总分",
  duration_minutes: "限时（分钟）",
  difficulty: "难度",
  sections: "题型结构",
  listen_max_plays: "听力最大播放次数",
};

export const GENERATION_STATUS_LABELS: Record<string, string> = {
  generating_framework: "生成框架中",
  framework_ready: "等待确认框架",
  generating_paper: "生成题目与核验中",
  paused_failed: "出卷已暂停",
  paused_verify: "核验未达标",
  saved: "已保存",
  cancelled: "已放弃",
};

export function emptyGenerationForm(): GenerationFormState {
  return {
    stage: "",
    subject: "",
    total_score: "",
    duration_minutes: "",
    difficulty: "",
    sections: [{ type: "single_choice", count: "", score_per_question: "" }],
    has_listening: false,
    listen_max_plays: "2",
  };
}

function toNumberOrNull(raw: string): number | null {
  const text = raw.trim();
  if (text.length === 0) {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** 表单 → 后端入参：无效/缺失项传 null，由后端按 BR-001 返回缺失字段。 */
export function toStartInput(form: GenerationFormState): GenerationStartInput {
  const sections: SectionSpec[] = [];
  for (const row of form.sections) {
    const count = toNumberOrNull(row.count);
    const score = toNumberOrNull(row.score_per_question);
    if (count !== null && count > 0 && score !== null && score > 0) {
      sections.push({ type: row.type, count, score_per_question: score });
    }
  }

  return {
    stage: form.stage.trim() || null,
    subject: form.subject.trim() || null,
    total_score: toNumberOrNull(form.total_score),
    duration_minutes: toNumberOrNull(form.duration_minutes),
    difficulty: form.difficulty.trim() || null,
    sections: sections.length > 0 ? sections : null,
    has_listening: form.has_listening,
    listen_max_plays: form.has_listening
      ? toNumberOrNull(form.listen_max_plays)
      : null,
  };
}

export function frameworkTotal(framework: FrameworkSection[]): number {
  const total = framework.reduce(
    (sum, section) => sum + section.count * section.score_per_question,
    0,
  );
  return Math.round(total * 100) / 100;
}

export function missingFieldsText(fields: string[]): string {
  return fields.map((field) => FIELD_LABELS[field] ?? field).join("、");
}

export function questionTypeLabel(type: string): string {
  return QUESTION_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type;
}

export function isGeneratingStatus(status: string): boolean {
  return status === "generating_framework" || status === "generating_paper";
}
