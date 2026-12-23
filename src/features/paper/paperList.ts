import type { ExamStatus, PaperSummary } from "@/types/ipc";

/** 按关键词过滤（名称 / 学习阶段 / 科目），不区分大小写（PG-001 INT-103）。 */
export function filterPapers(papers: PaperSummary[], keyword: string): PaperSummary[] {
  const needle = keyword.trim().toLowerCase();
  if (needle.length === 0) {
    return papers;
  }
  return papers.filter((paper) =>
    [paper.name, paper.stage, paper.subject].some((field) =>
      field.toLowerCase().includes(needle),
    ),
  );
}

export interface PaperGroup {
  key: string;
  stage: string;
  papers: PaperSummary[];
}

/** 原型学习阶段展示顺序：初中 → 高中 → 大学，其余阶段排在最后。 */
const STAGE_ORDER = ["初中", "高中", "大学"];

function stageRank(stage: string): number {
  const index = STAGE_ORDER.indexOf(stage);
  return index < 0 ? 99 : index;
}

/** 按学习阶段分组（与原型试卷库一致），组内保持后端排序（PG-001 EL-103）。 */
export function groupPapers(papers: PaperSummary[]): PaperGroup[] {
  const groups: PaperGroup[] = [];
  const index = new Map<string, PaperGroup>();

  for (const paper of papers) {
    let group = index.get(paper.stage);
    if (!group) {
      group = { key: paper.stage, stage: paper.stage, papers: [] };
      index.set(paper.stage, group);
      groups.push(group);
    }
    group.papers.push(paper);
  }

  return groups.sort((a, b) => stageRank(a.stage) - stageRank(b.stage));
}

/** 流程状态标签统一用词（INT-P06）。 */
export const EXAM_STATUS_LABELS: Record<ExamStatus, string> = {
  answering: "作答中",
  submitted: "已交卷",
  grading: "判分中",
  pending: "待判分",
  graded: "已判分",
};

/** 状态标签配色（与原型 statusTag 一致）。 */
export const EXAM_STATUS_TAGS: Record<ExamStatus, string> = {
  answering: "t-primary",
  submitted: "t-mute",
  grading: "t-warning",
  pending: "t-warning",
  graded: "t-success",
};

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  single_choice: "单选题",
  fill_in_blank: "填空题",
  short_answer: "简答题",
  essay: "论述题",
};
