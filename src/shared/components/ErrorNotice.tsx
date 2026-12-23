import Icon from "./Icon";
import { IpcError, errorMessage } from "@/services/ipc";

interface ErrorNoticeProps {
  /** 任意异常值；内部会归一化为用户可读提示 */
  error: unknown;
  /** 提供后，仅当错误可重试时显示「重试」按钮 */
  onRetry?: () => void;
}

/** 统一错误提示（原型 missing-tip 样式），按 retryable 决定是否给重试入口。 */
export default function ErrorNotice({ error, onRetry }: ErrorNoticeProps) {
  const retryable = error instanceof IpcError ? error.retryable : false;

  return (
    <div className="missing-tip" role="alert">
      <Icon name="alert" />
      <span style={{ flex: 1 }}>{errorMessage(error)}</span>
      {retryable && onRetry && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}
