/** 对话抽屉纯逻辑（AI-602）。 */

export function canSendChat(
  input: string,
  waiting: boolean,
  online: boolean,
): boolean {
  return online && !waiting && input.trim().length > 0;
}

export function chatPhaseHint(phase: string): string {
  if (phase === "restricted") {
    return "作答期间护栏生效：AI 只解释题意、概念与术语，不评价答案对错，也不提供答案或解题思路。";
  }
  return "判分已结束，可以讨论答案、思路与错因。";
}

export function chatEmptyText(phase: string): string {
  return phase === "restricted"
    ? "还没有对话。作答期可以问我题意、概念与术语。"
    : "还没有对话。可以向我提问解题思路或错因。";
}

export const ATTACH_LABEL = "附带当前界面内容";
