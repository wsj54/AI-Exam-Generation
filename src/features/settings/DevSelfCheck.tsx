import { useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import {
  IPC_EVENTS,
  call,
  onEvent,
  type GenerationFinishedPayload,
  type GenerationProgressPayload,
} from "@/services/ipc";
import type { TaskHandle } from "@/types/ipc";

/**
 * 开发自检面板（INFRA-002 / INFRA-004）：
 * - 「IPC 自检」用不存在的配置 id 触发 CONFIG_NOT_FOUND，验证错误契约与界面提示
 * - 「任务事件自检」验证长任务进度事件链路（demo_task 开发命令）
 *
 * AI-103 实现设置页时移除本组件与后端 demo_task。
 */
export default function DevSelfCheck() {
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  async function runContractCheck() {
    setPending(true);
    setError(null);
    setLines([]);
    try {
      // 用不存在的配置 id 触发 CONFIG_NOT_FOUND，验证「错误 → 界面提示」通路
      await call<unknown>("settings_delete_model_config", { id: "not-exist" });
      setLines(["调用成功（未预期：应返回 CONFIG_NOT_FOUND）"]);
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  async function runTaskCheck() {
    setPending(true);
    setError(null);
    setLines([]);

    const append = (line: string) => setLines((prev) => [...prev, line]);

    const unlistenProgress = await onEvent<GenerationProgressPayload>(
      IPC_EVENTS.generationProgress,
      (payload) => {
        const round = payload.round === null ? "" : `（第 ${payload.round} 轮）`;
        append(`进度 ${payload.stage}${round}：${payload.message}`);
      },
    );
    const unlistenFinished = await onEvent<GenerationFinishedPayload>(
      IPC_EVENTS.generationFinished,
      (payload) => append(`完成：paper_id=${payload.paper_id}`),
    );

    try {
      const handle = await call<TaskHandle>("demo_task");
      append(`已提交任务：${handle.task_id}`);
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
      window.setTimeout(() => {
        unlistenProgress();
        unlistenFinished();
      }, 2000);
    }
  }

  return (
    <section className="dev-check">
      <div className="dev-check__actions">
        <button type="button" onClick={runContractCheck} disabled={pending}>
          IPC 自检
        </button>
        <button type="button" onClick={runTaskCheck} disabled={pending}>
          任务事件自检
        </button>
      </div>
      {lines.length > 0 && (
        <ul className="dev-check__lines">
          {lines.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      )}
      {error !== null && <ErrorNotice error={error} onRetry={runContractCheck} />}
    </section>
  );
}
