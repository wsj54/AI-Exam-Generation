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
  subject: string;
  papers: PaperSummary[];
}

/** 按学习阶段 / 科目分组，保持后端排序（PG-001 EL-103）。 */
export function groupPapers(papers: PaperSummary[]): PaperGroup[] {
  const groups: PaperGroup[] = [];
  const index = new Map<string, PaperGroup>();

  for (const paper of papers) {
    const key = `${paper.stage}||${paper.subject}`;
    let group = index.get(key);
    if (!group) {
      group = { key, stage: paper.stage, subject: paper.subject, papers: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.papers.push(paper);
  }

  return groups;
}

/** 流程状态标签统一用词（INT-P06）。 */
export const EXAM_STATUS_LABELS: Record<ExamStatus, string> = {
  answering: "作答中",
  submitted: "已交卷",
  grading: "判分中",
  pending: "待判分",
  graded: "已判分",
};

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  single_choice: "单选题",
  fill_in_blank: "填空题",
  short_answer: "简答题",
  essay: "论述题",
};
