import type { QuestionPreview } from "@/types/ipc";

/** 统计填空题空位：与后端一致，连续两个及以上下划线（含全角）记为一空。 */
export function countBlanks(stem: string): number {
  const matches = stem.match(/[_＿]{2,}/g);
  return matches ? matches.length : 0;
}

/** 单选选项取值：优先取前缀字母（如 "A. 甲" → "A"），否则保留原文。 */
export function optionValue(option: string, index: number): string {
  const match = /^([A-Za-z])\s*[.、．:：)）]/.exec(option.trim());
  if (match) {
    return match[1].toUpperCase();
  }
  return option.trim() || String.fromCharCode(65 + index);
}

/** 判定某题是否已作答（用于顶部作答进度）。 */
export function isAnswered(
  question: QuestionPreview,
  answers: Record<string, unknown>,
): boolean {
  const value = answers[question.id];

  switch (question.type) {
    case "single_choice":
      return typeof value === "string" && value.trim().length > 0;
    case "fill_in_blank":
      return (
        Array.isArray(value) &&
        value.some((item) => typeof item === "string" && item.trim().length > 0)
      );
    case "short_answer":
    case "essay":
      return typeof value === "string" && value.trim().length > 0;
  }
}

/** 已作答题目数。 */
export function answeredCount(
  questions: QuestionPreview[],
  answers: Record<string, unknown>,
): number {
  return questions.filter((question) => isAnswered(question, answers)).length;
}

/** 读取填空题当前值，不足空数时补空字符串。 */
export function fillValues(
  answers: Record<string, unknown>,
  questionId: string,
  blanks: number,
): string[] {
  const raw = answers[questionId];
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: blanks }, (_, index) =>
    typeof list[index] === "string" ? (list[index] as string) : "",
  );
}

/** 听力剩余可用次数（不低于 0）。 */
export function listenRemaining(maxPlays: number, used: number): number {
  return Math.max(0, maxPlays - used);
}

/** 剩余时间是否进入警示状态（阈值 60 秒，ST-407 原型阶段约定）。 */
export const COUNTDOWN_WARN_SECONDS = 60;

export function isCountdownWarning(remaining: number): boolean {
  return remaining > 0 && remaining <= COUNTDOWN_WARN_SECONDS;
}

export const GUARDRAIL_HINT =
  "作答期间：AI 只解释题意、概念与术语，可指出题面歧义或疑似出错；不会评价答案对错，也不提供答案或解题思路。闲聊会被提醒专注做题。";
