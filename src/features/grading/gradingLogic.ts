import type { QuestionType } from "@/types/ipc";

export interface EditQuestionFormState {
  type: QuestionType;
  score: string;
  stem: string;
  optionsText: string;
  answerText: string;
  criteriaText: string;
}

export function editFormFromItem(
  type: QuestionType,
  score: number,
  stem: string,
  options?: string[],
  standardAnswer?: string,
  criteria?: string,
): EditQuestionFormState {
  return {
    type,
    score: String(score),
    stem,
    optionsText: (options ?? []).join("\n"),
    answerText:
      type === "fill_in_blank"
        ? (standardAnswer ?? "").split("；").join("\n")
        : (standardAnswer ?? ""),
    criteriaText: criteria ?? "",
  };
}

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 把改题表单转换为后端 Question 结构；不合法返回错误文案。 */
export function buildEditedQuestion(
  questionId: string,
  values: EditQuestionFormState,
): { question: Record<string, unknown> } | { error: string } {
  const score = Number(values.score);
  if (!Number.isFinite(score) || score <= 0) {
    return { error: "请填写大于 0 的分值" };
  }
  const stem = values.stem.trim();
  if (stem.length === 0) {
    return { error: "请填写题干" };
  }

  const base: Record<string, unknown> = {
    id: questionId,
    type: values.type,
    score,
    stem,
  };

  switch (values.type) {
    case "single_choice": {
      const options = lines(values.optionsText);
      if (options.length < 2) {
        return { error: "单选题至少需要 2 个选项（每行一个）" };
      }
      const answer = values.answerText.trim();
      if (answer.length === 0) {
        return { error: "请填写标准答案" };
      }
      return { question: { ...base, options, answer } };
    }
    case "fill_in_blank": {
      const answers = lines(values.answerText);
      if (answers.length === 0) {
        return { error: "请填写每空的答案（每行一个）" };
      }
      return { question: { ...base, answer: answers } };
    }
    case "short_answer":
    case "essay": {
      const answer = values.answerText.trim();
      const criteria = values.criteriaText.trim();
      if (answer.length === 0) {
        return { error: "请填写参考答案" };
      }
      if (criteria.length === 0) {
        return { error: "主观题必须填写评分标准" };
      }
      return { question: { ...base, answer, criteria } };
    }
  }
}

export const VERIFY_ISSUE_LABELS: Record<string, string> = {
  duplicate: "重复题",
  out_of_scope: "超纲",
  knowledge_error: "知识性错误",
  structure: "结构问题",
};
