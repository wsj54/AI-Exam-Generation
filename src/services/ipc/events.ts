import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ApiError } from "@/types/ipc";

/** 事件名常量（ARCHITECTURE 7.1.3），避免各处手写字符串。 */
export const IPC_EVENTS = {
  generationProgress: "generation.progress",
  generationFinished: "generation.finished",
  generationFailed: "generation.failed",
  gradingProgress: "grading.progress",
  gradingFinished: "grading.finished",
  examTimeup: "exam.timeup",
  chatReply: "chat.reply",
} as const;

export interface GenerationProgressPayload {
  task_id: string;
  /** 阶段标识：framework / section / verify 等 */
  stage: string;
  /** 核验轮次；非核验阶段为 null */
  round: number | null;
  message: string;
}

export interface GenerationFinishedPayload {
  task_id: string;
  /** 出卷任务完成时可为空（框架阶段或失败暂停无试卷） */
  paper_id?: string | null;
  session_id?: string;
  status?: string;
}

export interface GenerationFailedPayload {
  task_id: string;
  error: ApiError;
}

export interface GradingProgressPayload {
  task_id: string;
  done: number;
  total: number;
}

export interface GradingFinishedPayload {
  task_id: string;
  exam_id: string;
  status: "graded" | "pending";
}

export interface ExamTimeupPayload {
  exam_id: string;
}

export interface ChatReplyPayload {
  task_id: string;
  paper_id?: string;
  message_id?: string;
  /** AI 回复正文（非流式整段返回） */
  message?: string;
  /** 护栏后置检查是否替换了越界输出 */
  replaced?: boolean;
  /** 调用失败时的结构化错误 */
  error?: ApiError;
}

/** 订阅任意后端事件，返回取消订阅函数。 */
export function onEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<UnlistenFn> {
  return listen<T>(eventName, (event) => handler(event.payload));
}

/** 出卷阶段与核验轮次进度（DC-009）。 */
export function onGenerationProgress(
  handler: (payload: GenerationProgressPayload) => void,
): Promise<UnlistenFn> {
  return onEvent<GenerationProgressPayload>(IPC_EVENTS.generationProgress, handler);
}

/** 判分进度。 */
export function onGradingProgress(
  handler: (payload: GradingProgressPayload) => void,
): Promise<UnlistenFn> {
  return onEvent<GradingProgressPayload>(IPC_EVENTS.gradingProgress, handler);
}

/** 时间到自动交卷（BR-027）。 */
export function onExamTimeup(
  handler: (payload: ExamTimeupPayload) => void,
): Promise<UnlistenFn> {
  return onEvent<ExamTimeupPayload>(IPC_EVENTS.examTimeup, handler);
}
