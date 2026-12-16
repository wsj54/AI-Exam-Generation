import { useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { call } from "@/services/ipc";

/**
 * 临时自检面板（INFRA-002）：验证「前端 → IPC → 后端错误契约 → 界面提示」通路。
 *
 * 调用的 settings_get 当前是契约占位实现，预期返回结构化错误并在此展示。
 * INFRA-006 实现真实应用外壳时删除本文件。
 */
export default function IpcSelfCheck() {
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function run() {
    setPending(true);
    setResult(null);
    setError(null);
    try {
      const value = await call<unknown>("settings_get");
      setResult(`调用成功：${JSON.stringify(value)}`);
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="ipc-selfcheck">
      <button type="button" onClick={run} disabled={pending}>
        {pending ? "调用中…" : "IPC 自检"}
      </button>
      {result && <p>{result}</p>}
      {error !== null && <ErrorNotice error={error} onRetry={run} />}
    </section>
  );
}
