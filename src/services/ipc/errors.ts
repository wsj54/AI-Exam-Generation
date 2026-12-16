import { ERROR_CODES, type ApiError, type ErrorCode } from "@/types/ipc";

/**
 * 前端 IPC 错误：承载后端结构化 ApiError（ARCHITECTURE 7.5 / DEC-019）。
 * 界面按 code 分支、按 message 展示、按 retryable 决定是否给重试入口。
 */
export class IpcError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(payload: ApiError) {
    super(payload.message);
    this.name = "IpcError";
    this.code = payload.code;
    this.retryable = payload.retryable;
    this.details = payload.details;
  }

  toPayload(): ApiError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      details: this.details,
    };
  }
}

function isErrorCode(value: unknown): value is ErrorCode {
  return (
    typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value)
  );
}

/** 校验后端返回值是否符合 ApiError 结构。 */
export function isApiErrorPayload(value: unknown): value is ApiError {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    isErrorCode(candidate.code) &&
    typeof candidate.message === "string" &&
    typeof candidate.retryable === "boolean"
  );
}

/**
 * 把任意 reject 值归一化为 IpcError。
 *
 * Tauri 命令失败时若返回结构化错误会原样透出；命令未注册、序列化失败等情况
 * 只会给出字符串，此时按 INTERNAL 处理，保证界面始终有话可说。
 */
export function toIpcError(raw: unknown): IpcError {
  if (raw instanceof IpcError) {
    return raw;
  }
  if (isApiErrorPayload(raw)) {
    return new IpcError(raw);
  }
  const message =
    typeof raw === "string" && raw.trim().length > 0
      ? raw
      : "发生未知错误，请查看日志";
  return new IpcError({ code: "INTERNAL", message, retryable: false });
}

/** 取用户可读的错误提示，供 toast / 错误提示组件使用。 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return toIpcError(error).message;
}
