import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { formatRemaining } from "@/shared/utils/time";
import { call, IpcError } from "@/services/ipc";
import { useNavStore } from "@/stores/nav";
import type {
  GenerationSessionView,
  GenerationStartResult,
  GenerationTaskAck,
  OkResponse,
} from "@/types/ipc";
import {
  FIELD_LABELS,
  GENERATION_STATUS_LABELS,
  QUESTION_TYPE_OPTIONS,
  emptyGenerationForm,
  frameworkTotal,
  isGeneratingStatus,
  questionTypeLabel,
  toStartInput,
  type GenerationFormState,
  type SectionFormRow,
} from "./generationLogic";

const STORAGE_KEY = "ai-exam-generation:generation-session";

/** PG-003 出卷对话页（全屏独立页，AI-303）：定参 → 框架确认 → 出题核验 → 保存。 */
export default function GenerationPage() {
  const navigate = useNavStore((state) => state.navigate);
  const online = useOnlineStatus();

  const [form, setForm] = useState<GenerationFormState>(() => emptyGenerationForm());
  const [sessionId, setSessionId] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [session, setSession] = useState<GenerationSessionView | null>(null);
  const [loading, setLoading] = useState(Boolean(sessionId));
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showAdjust, setShowAdjust] = useState(false);
  const [adjustText, setAdjustText] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);

  const [elapsed, setElapsed] = useState(0);
  const navigatedRef = useRef(false);

  const clearSession = useCallback(() => {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // 存储不可用时忽略
    }
    setSessionId(null);
    setSession(null);
    setForm(emptyGenerationForm());
    setElapsed(0);
    setShowAdjust(false);
    setAdjustText("");
    setNotice(null);
  }, []);

  const refreshSession = useCallback(async (id: string) => {
    try {
      const view = await call<GenerationSessionView>("generation_get", {
        session_id: id,
      });
      setSession(view);
      return view;
    } catch (err) {
      if (err instanceof IpcError && err.code === "SESSION_NOT_FOUND") {
        clearSession();
      } else {
        setError(err);
      }
      return null;
    }
  }, [clearSession]);

  // 恢复上次未完成会话（DEC-016 / 可离开页面回来查看）
  useEffect(() => {
    if (!sessionId) {
      setLoading(false);
      return;
    }
    let active = true;
    refreshSession(sessionId).finally(() => {
      if (active) {
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status = session?.status ?? "";

  // 进行中状态轮询刷新（任务进度由后端持久化，事件为辅）
  useEffect(() => {
    if (!sessionId || !isGeneratingStatus(status)) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshSession(sessionId);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [sessionId, status, refreshSession]);

  // 已用时长
  useEffect(() => {
    if (!isGeneratingStatus(status)) {
      return;
    }
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status, sessionId]);

  // 保存成功 → 清空会话并进入试卷详情（LINK-301）
  useEffect(() => {
    if (session?.status === "saved" && session.paper_id && !navigatedRef.current) {
      navigatedRef.current = true;
      const paperId = session.paper_id;
      clearSession();
      navigate({ name: "paperDetail", paperId });
    }
  }, [session, clearSession, navigate]);

  function updateField<K extends keyof GenerationFormState>(
    key: K,
    value: GenerationFormState[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function updateSection(index: number, patch: Partial<SectionFormRow>) {
    setForm((prev) => ({
      ...prev,
      sections: prev.sections.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    }));
  }

  function addSection() {
    setForm((prev) => ({
      ...prev,
      sections: [
        ...prev.sections,
        { type: "short_answer", count: "", score_per_question: "" },
      ],
    }));
  }

  function removeSection(index: number) {
    setForm((prev) => ({
      ...prev,
      sections: prev.sections.filter((_, rowIndex) => rowIndex !== index),
    }));
  }

  async function handleStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await call<GenerationStartResult>("generation_start", {
        input: toStartInput(form),
      });

      if (result.missing_fields.length > 0) {
        const missing = result.missing_fields;
        setNotice(
          `信息还不完整，请补充以下内容后再开始出卷：\n${missing
            .map((field) => `${FIELD_LABELS[field] ?? field}：__`)
            .join("\n")}`,
        );
        return;
      }

      if (result.session_id) {
        setSessionId(result.session_id);
        navigatedRef.current = false;
        setElapsed(0);
        try {
          window.sessionStorage.setItem(STORAGE_KEY, result.session_id);
        } catch {
          // 存储不可用时退化为在页内查看
        }
        setNotice(null);
        await refreshSession(result.session_id);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirmFramework(adjustment?: string) {
    if (!sessionId) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await call<GenerationTaskAck>("generation_confirm_framework", {
        session_id: sessionId,
        adjustment: adjustment ?? null,
      });
      setShowAdjust(false);
      setAdjustText("");
      await refreshSession(sessionId);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function resume(decision: "continue" | "restart" | "accept") {
    if (!sessionId) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await call<GenerationTaskAck>("generation_resume", {
        session_id: sessionId,
        decision,
      });
      const view = await refreshSession(sessionId);
      if (decision === "accept" && view?.paper_id) {
        navigatedRef.current = true;
        clearSession();
        navigate({ name: "paperDetail", paperId: view.paper_id });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function cancelGeneration() {
    setConfirmCancel(false);
    setError(null);
    if (!sessionId) {
      navigate({ name: "paperLibrary" });
      return;
    }
    setBusy(true);
    try {
      await call<OkResponse>("generation_cancel", { session_id: sessionId });
      clearSession();
      navigate({ name: "paperLibrary" });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function handleBack() {
    if (sessionId && session && session.status !== "saved") {
      setConfirmCancel(true);
    } else {
      navigate({ name: "paperLibrary" });
    }
  }

  const notBound =
    error instanceof IpcError && error.code === "NO_MODEL_BOUND";

  return (
    <section className="page">
      <header className="page__header">
        <div className="page__title-row">
          <button type="button" onClick={handleBack}>
            返回
          </button>
          <h2>新建出卷</h2>
          {status && (
            <span className="badge">
              {GENERATION_STATUS_LABELS[status] ?? status}
            </span>
          )}
        </div>
        {session?.params && (
          <span className="page__meta">
            {session.params.stage} · {session.params.subject} ·{" "}
            {session.params.total_score} 分 · {session.params.duration_minutes}{" "}
            分钟
          </span>
        )}
      </header>

      {!online && (
        <p className="banner banner--warn">
          网络不可用：出卷、核验不可用，已生成的内容不会丢失，请恢复网络后继续。
        </p>
      )}

      {error !== null && (
        <div className="generation-error">
          <ErrorNotice error={error} />
          {notBound && (
            <button
              type="button"
              onClick={() => navigate({ name: "settings" })}
            >
              去设置
            </button>
          )}
        </div>
      )}

      {loading && !session ? (
        <p className="page__hint">正在恢复未完成的出卷…</p>
      ) : session ? (
        <GenerationSessionPanel
          session={session}
          online={online}
          busy={busy}
          elapsed={elapsed}
          showAdjust={showAdjust}
          adjustText={adjustText}
          onToggleAdjust={() => setShowAdjust((value) => !value)}
          onChangeAdjust={setAdjustText}
          onConfirm={() => void confirmFramework()}
          onSubmitAdjust={() => void confirmFramework(adjustText)}
          onResume={(decision) => void resume(decision)}
          onRequestCancel={() => setConfirmCancel(true)}
        />
      ) : (
        <form className="settings-form generation-form" onSubmit={handleStart}>
          <p className="assistant-message" role="note">
            你好，我是出卷助手。请告诉我学习阶段、科目、总分、限时、难度和题型结构；
            如果含听力题，还需要确认听力最大播放次数。
          </p>

          {notice !== null && (
            <p className="assistant-message assistant-message--ask" role="status">
              {notice}
            </p>
          )}

          <div className="form-grid">
            <label className="field">
              <span>学习阶段</span>
              <input
                type="text"
                value={form.stage}
                onChange={(e) => updateField("stage", e.target.value)}
                placeholder="例如：初中"
              />
            </label>
            <label className="field">
              <span>科目</span>
              <input
                type="text"
                value={form.subject}
                onChange={(e) => updateField("subject", e.target.value)}
                placeholder="例如：物理"
              />
            </label>
            <label className="field">
              <span>总分</span>
              <input
                type="number"
                min={1}
                max={300}
                value={form.total_score}
                onChange={(e) => updateField("total_score", e.target.value)}
                placeholder="例如：100"
              />
            </label>
            <label className="field">
              <span>限时（分钟）</span>
              <input
                type="number"
                min={1}
                max={600}
                value={form.duration_minutes}
                onChange={(e) => updateField("duration_minutes", e.target.value)}
                placeholder="例如：90"
              />
            </label>
            <label className="field">
              <span>难度</span>
              <input
                type="text"
                value={form.difficulty}
                onChange={(e) => updateField("difficulty", e.target.value)}
                placeholder="例如：中等"
              />
            </label>
          </div>

          <fieldset className="field">
            <legend>题型结构（题型、题量、每题分值需合计等于总分）</legend>
            <div className="section-rows">
              {form.sections.map((row, index) => (
                <div key={index} className="section-row">
                  <select
                    value={row.type}
                    onChange={(e) => updateSection(index, { type: e.target.value })}
                    aria-label="题型"
                  >
                    {QUESTION_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={row.count}
                    onChange={(e) => updateSection(index, { count: e.target.value })}
                    placeholder="题量"
                    aria-label="题量"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={row.score_per_question}
                    onChange={(e) =>
                      updateSection(index, { score_per_question: e.target.value })
                    }
                    placeholder="每题分值"
                    aria-label="每题分值"
                  />
                  <button
                    type="button"
                    onClick={() => removeSection(index)}
                    disabled={form.sections.length <= 1}
                  >
                    移除
                  </button>
                </div>
              ))}
              <button type="button" onClick={addSection}>
                添加题型
              </button>
            </div>
          </fieldset>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.has_listening}
              onChange={(e) => updateField("has_listening", e.target.checked)}
            />
            含听力题
          </label>

          {form.has_listening && (
            <label className="field">
              <span>每段音频最大播放次数（1～5，默认 2）</span>
              <input
                type="number"
                min={1}
                max={5}
                value={form.listen_max_plays}
                onChange={(e) => updateField("listen_max_plays", e.target.value)}
              />
            </label>
          )}

          <div className="page__actions">
            <button
              type="submit"
              className="button--primary"
              disabled={busy || !online}
              title={!online ? "网络不可用，出卷需联网" : undefined}
            >
              {busy ? "发送中…" : "发送出卷要求"}
            </button>
          </div>
        </form>
      )}

      {confirmCancel && (
        <ConfirmDialog
          title="放弃出卷"
          message="确认放弃本次出卷？未保存的内容将被丢弃。"
          confirmText="放弃出卷"
          danger
          onConfirm={() => void cancelGeneration()}
          onCancel={() => setConfirmCancel(false)}
        />
      )}
    </section>
  );
}

interface PanelProps {
  session: GenerationSessionView;
  online: boolean;
  busy: boolean;
  elapsed: number;
  showAdjust: boolean;
  adjustText: string;
  onToggleAdjust: () => void;
  onChangeAdjust: (text: string) => void;
  onConfirm: () => void;
  onSubmitAdjust: () => void;
  onResume: (decision: "continue" | "restart" | "accept") => void;
  onRequestCancel: () => void;
}

function GenerationSessionPanel({
  session,
  online,
  busy,
  elapsed,
  showAdjust,
  adjustText,
  onToggleAdjust,
  onChangeAdjust,
  onConfirm,
  onSubmitAdjust,
  onResume,
  onRequestCancel,
}: PanelProps) {
  const framework = session.framework ?? [];

  if (session.status === "framework_ready") {
    return (
      <div className="generation-panel">
        <section className="settings-section">
          <div className="settings-section__header">
            <h3>结构化框架卡片</h3>
            <span className="page__meta">
              合计 {frameworkTotal(framework)} 分
            </span>
          </div>

          <table className="framework-table">
            <thead>
              <tr>
                <th>大题</th>
                <th>题型</th>
                <th>题量</th>
                <th>每题分值</th>
                <th>小计</th>
              </tr>
            </thead>
            <tbody>
              {framework.map((section, index) => (
                <tr key={`${section.section}-${index}`}>
                  <td>{section.section}</td>
                  <td>{questionTypeLabel(section.type)}</td>
                  <td>{section.count}</td>
                  <td>{section.score_per_question}</td>
                  <td>{section.count * section.score_per_question}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={onConfirm}
              disabled={busy || !online}
            >
              确认，开始出题
            </button>
            <button type="button" onClick={onToggleAdjust} disabled={busy}>
              {showAdjust ? "收起调整" : "继续调整"}
            </button>
          </div>

          {showAdjust && (
            <div className="settings-form">
              <label className="field">
                <span>调整意见</span>
                <textarea
                  className="exam-textarea"
                  rows={3}
                  value={adjustText}
                  placeholder="例如：单选题减为 8 题，简答题每题 12 分"
                  onChange={(e) => onChangeAdjust(e.target.value)}
                />
              </label>
              <div className="page__actions">
                <button
                  type="button"
                  onClick={onSubmitAdjust}
                  disabled={busy || !online || adjustText.trim().length === 0}
                >
                  提交调整
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (isGeneratingStatus(session.status)) {
    const progress = session.last_progress;
    const roundText =
      progress?.round != null ? `（第 ${progress.round} 轮）` : "";
    return (
      <div className="generation-panel">
        <section className="settings-section">
          <div className="settings-section__header">
            <h3>生成进度</h3>
            <span className="page__meta">已用时 {formatRemaining(elapsed)}</span>
          </div>
          <p role="status" className="generation-progress">
            {progress ? progress.message : "正在处理…"}
            {roundText}
          </p>
          <p className="page__hint">
            可以离开此页面，进度会保留；返回后继续查看。
          </p>
        </section>
      </div>
    );
  }

  if (session.status === "paused_failed") {
    return (
      <div className="generation-panel">
        <section className="settings-section">
          <h3>出卷已暂停</h3>
          <p className="banner banner--warn" role="alert">
            {session.error_message ?? "生成失败，请选择继续生成、重来或放弃。"}
          </p>
          <p className="page__hint">已完成的内容已保留。</p>
          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={() => onResume("continue")}
              disabled={busy || !online}
            >
              继续生成
            </button>
            <button
              type="button"
              onClick={() => onResume("restart")}
              disabled={busy || !online}
            >
              重来
            </button>
            <button type="button" onClick={onRequestCancel} disabled={busy}>
              放弃
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (session.status === "paused_verify") {
    return (
      <div className="generation-panel">
        <section className="settings-section">
          <h3>核验 3 轮后仍未达标</h3>
          <ul className="issue-list">
            {session.verify_issues.map((issue, index) => (
              <li key={`${issue.question_id}-${index}`}>
                <strong>{issue.question_id || "整卷"}</strong>
                <span className="badge">{issue.issue_type}</span>
                <span>{issue.description}</span>
              </li>
            ))}
          </ul>
          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={() => onResume("accept")}
              disabled={busy}
            >
              接受当前结果
            </button>
            <button
              type="button"
              onClick={() => onResume("continue")}
              disabled={busy || !online}
            >
              继续修订
            </button>
            <button
              type="button"
              onClick={() => onResume("restart")}
              disabled={busy || !online}
            >
              重新生成
            </button>
            <button type="button" onClick={onRequestCancel} disabled={busy}>
              放弃
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="generation-panel">
      <section className="settings-section">
        <h3>{GENERATION_STATUS_LABELS[session.status] ?? session.status}</h3>
        <p className="page__hint">请稍候…</p>
      </section>
    </div>
  );
}
