import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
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
    <>
      <div className="gen-top">
        <button
          type="button"
          className="icon-btn"
          onClick={handleBack}
          aria-label="放弃出卷"
          title="返回"
        >
          <Icon name="arrow-left" />
        </button>
        <b>新建出卷</b>
        <span className="page-sub">
          对话补齐 6 项信息 → 确认框架 → 自动出题与核验
        </span>
        {status && (
          <span className="tag t-mute">
            {GENERATION_STATUS_LABELS[status] ?? status}
          </span>
        )}
        {session?.params && (
          <span className="page-sub" style={{ marginLeft: "auto" }}>
            {session.params.stage} · {session.params.subject} ·{" "}
            {session.params.total_score} 分 · {session.params.duration_minutes}{" "}
            分钟
          </span>
        )}
      </div>

      <div className="gen-wrap">
        <div className="chat-flow">
          <div className="msg msg-ai reveal">
            <div className="msg-ava">
              <Icon name="sparkles" />
            </div>
            <div className="msg-body">
              {`你好，我来帮你出一套自测卷。出卷前需要 6 项必要信息：
1. 学习阶段（小学 / 初中 / 高中 / 大学）
2. 科目
3. 总分
4. 限时（分钟）
5. 难度
6. 题型结构（各题型题量与分值分配）

请在下方填写，缺什么我会追问。`}
            </div>
          </div>

          {!online && (
            <div className="exam-banner" role="note">
              <Icon name="alert" />
              <span>
                网络不可用：出卷、核验不可用，已生成的内容不会丢失，请恢复网络后继续。
              </span>
            </div>
          )}

          {error !== null && (
            <div>
              <ErrorNotice error={error} />
              {notBound && (
                <div className="page-actions" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => navigate({ name: "settings" })}
                  >
                    去设置
                  </button>
                </div>
              )}
            </div>
          )}

          {loading && !session ? (
            <div className="card card-pad reveal">
              <div className="grade-progress">
                <div className="spinner" />
                正在恢复未完成的出卷…
              </div>
            </div>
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
            <>
              {notice !== null && (
                <div className="msg msg-ai reveal">
                  <div className="msg-ava">
                    <Icon name="sparkles" />
                  </div>
                  <div className="msg-body" role="status">
                    {notice}
                  </div>
                </div>
              )}

              <form className="card card-pad reveal" onSubmit={handleStart}>
                <div className="section-title">
                  <Icon name="file-text" /> 出卷信息
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="genStage">学习阶段</label>
                    <input
                      id="genStage"
                      className="input"
                      type="text"
                      value={form.stage}
                      onChange={(e) => updateField("stage", e.target.value)}
                      placeholder="例如：初中"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="genSubject">科目</label>
                    <input
                      id="genSubject"
                      className="input"
                      type="text"
                      value={form.subject}
                      onChange={(e) => updateField("subject", e.target.value)}
                      placeholder="例如：物理"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="genTotal">总分</label>
                    <input
                      id="genTotal"
                      className="input"
                      type="number"
                      min={1}
                      max={300}
                      value={form.total_score}
                      onChange={(e) => updateField("total_score", e.target.value)}
                      placeholder="例如：100"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="genDuration">限时（分钟）</label>
                    <input
                      id="genDuration"
                      className="input"
                      type="number"
                      min={1}
                      max={600}
                      value={form.duration_minutes}
                      onChange={(e) =>
                        updateField("duration_minutes", e.target.value)
                      }
                      placeholder="例如：90"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="genDifficulty">难度</label>
                    <input
                      id="genDifficulty"
                      className="input"
                      type="text"
                      value={form.difficulty}
                      onChange={(e) => updateField("difficulty", e.target.value)}
                      placeholder="例如：中等"
                    />
                  </div>
                </div>

                <div className="field">
                  <label>题型结构（题型、题量、每题分值需合计等于总分）</label>
                  <div className="section-rows">
                    {form.sections.map((row, index) => (
                      <div key={index} className="section-row">
                        <select
                          className="input"
                          value={row.type}
                          onChange={(e) =>
                            updateSection(index, { type: e.target.value })
                          }
                          aria-label="题型"
                        >
                          {QUESTION_TYPE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          value={row.count}
                          onChange={(e) =>
                            updateSection(index, { count: e.target.value })
                          }
                          placeholder="题量"
                          aria-label="题量"
                        />
                        <input
                          className="input"
                          type="number"
                          min={0}
                          step="0.5"
                          value={row.score_per_question}
                          onChange={(e) =>
                            updateSection(index, {
                              score_per_question: e.target.value,
                            })
                          }
                          placeholder="每题分值"
                          aria-label="每题分值"
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="移除"
                          aria-label="移除题型"
                          onClick={() => removeSection(index)}
                          disabled={form.sections.length <= 1}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    ))}
                    <div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={addSection}
                      >
                        <Icon name="plus" />
                        添加题型
                      </button>
                    </div>
                  </div>
                </div>

                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={form.has_listening}
                    onChange={(e) =>
                      updateField("has_listening", e.target.checked)
                    }
                  />
                  含听力题
                </label>

                {form.has_listening && (
                  <div className="field" style={{ maxWidth: 280 }}>
                    <label htmlFor="genListen">
                      每段音频最大播放次数（1～5，默认 2）
                    </label>
                    <input
                      id="genListen"
                      className="input"
                      type="number"
                      min={1}
                      max={5}
                      value={form.listen_max_plays}
                      onChange={(e) =>
                        updateField("listen_max_plays", e.target.value)
                      }
                    />
                  </div>
                )}

                <div className="page-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !online}
                    title={!online ? "网络不可用，出卷需联网" : undefined}
                  >
                    <Icon name="send" />
                    {busy ? "发送中…" : "发送出卷要求"}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {confirmCancel && (
        <ConfirmDialog
          title="放弃出卷"
          message="未保存的框架与对话内容将被丢弃。确认放弃本次出卷？"
          confirmText="放弃并返回"
          danger
          onConfirm={() => void cancelGeneration()}
          onCancel={() => setConfirmCancel(false)}
        />
      )}
    </>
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
      <>
        <div className="msg msg-ai reveal">
          <div className="msg-ava">
            <Icon name="sparkles" />
          </div>
          <div className="msg-body">信息齐全了，先给你试卷框架确认：</div>
        </div>

        <div className="fw-card reveal">
          <div className="fw-head">
            <Icon name="list" />
            试卷框架
          </div>
          <table>
            <thead>
              <tr>
                <th>小节</th>
                <th>题型</th>
                <th className="num">题量</th>
                <th className="num">每题分值</th>
                <th className="num">小计</th>
              </tr>
            </thead>
            <tbody>
              {framework.map((section, index) => (
                <tr key={`${section.section}-${index}`}>
                  <td>{section.section}</td>
                  <td>{questionTypeLabel(section.type)}</td>
                  <td className="num">{section.count}</td>
                  <td className="num">{section.score_per_question} 分</td>
                  <td className="num">
                    {section.count * section.score_per_question} 分
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={4}>合计</td>
                <td className="num">{frameworkTotal(framework)} 分</td>
              </tr>
            </tbody>
          </table>
          <div className="fw-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onConfirm}
              disabled={busy || !online}
            >
              确认，开始出题
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onToggleAdjust}
              disabled={busy}
            >
              {showAdjust ? "收起调整" : "继续调整"}
            </button>
          </div>
        </div>

        {showAdjust && (
          <div className="card card-pad reveal">
            <div className="field">
              <label htmlFor="adjustText">调整意见</label>
              <textarea
                id="adjustText"
                className="input"
                rows={3}
                value={adjustText}
                placeholder="例如：单选题减为 8 题，简答题每题 12 分"
                onChange={(e) => onChangeAdjust(e.target.value)}
              />
            </div>
            <div className="page-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={onSubmitAdjust}
                disabled={busy || !online || adjustText.trim().length === 0}
              >
                提交调整
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (isGeneratingStatus(session.status)) {
    const progress = session.last_progress;
    const roundText =
      progress?.round != null ? `（第 ${progress.round} 轮）` : "";
    const frameworkDoing = session.status === "generating_framework";
    return (
      <>
        <div className="msg msg-ai reveal">
          <div className="msg-ava">
            <Icon name="sparkles" />
          </div>
          <div className="msg-body" role="status">
            {progress ? progress.message : "正在处理…"}
            {roundText}
          </div>
        </div>

        <div className="steps-card reveal">
          <div className={frameworkDoing ? "step doing" : "step done"}>
            <span className="st-ic" />
            <span>生成框架</span>
          </div>
          <div className={frameworkDoing ? "step" : "step doing"}>
            <span className="st-ic" />
            <span>生成题目与核验</span>
          </div>
          <div className="step">
            <span className="st-ic" />
            <span>保存试卷</span>
          </div>
        </div>

        <div className="page-sub" style={{ textAlign: "center" }}>
          已用时 {formatRemaining(elapsed)}，可以离开此页面，进度会保留；返回后继续查看。
        </div>
      </>
    );
  }

  if (session.status === "paused_failed") {
    return (
      <>
        <div className="msg msg-ai reveal">
          <div className="msg-ava">
            <Icon name="sparkles" />
          </div>
          <div className="msg-body" role="alert">
            {session.error_message ?? "生成失败，请选择继续生成、重来或放弃。"}
          </div>
        </div>
        <div className="card card-pad reveal">
          <div className="page-sub" style={{ marginBottom: 12 }}>
            已完成的内容已保留。
          </div>
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onResume("continue")}
              disabled={busy || !online}
            >
              继续生成
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onResume("restart")}
              disabled={busy || !online}
            >
              重来
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onRequestCancel}
              disabled={busy}
            >
              放弃
            </button>
          </div>
        </div>
      </>
    );
  }

  if (session.status === "paused_verify") {
    return (
      <>
        <div className="msg msg-ai reveal">
          <div className="msg-ava">
            <Icon name="sparkles" />
          </div>
          <div className="msg-body">核验 3 轮后仍未达标：</div>
        </div>
        <div className="card card-pad reveal">
          {session.verify_issues.map((issue, index) => (
            <div key={`${issue.question_id}-${index}`} className="qr-section">
              <b>
                {issue.question_id || "整卷"} · {issue.issue_type}
              </b>
              <div className="val reason">{issue.description}</div>
            </div>
          ))}
          <div className="page-actions" style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onResume("accept")}
              disabled={busy}
            >
              接受当前结果
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onResume("continue")}
              disabled={busy || !online}
            >
              继续修订
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onResume("restart")}
              disabled={busy || !online}
            >
              重新生成
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onRequestCancel}
              disabled={busy}
            >
              放弃
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="msg msg-ai reveal">
      <div className="msg-ava">
        <Icon name="sparkles" />
      </div>
      <div className="msg-body">
        {GENERATION_STATUS_LABELS[session.status] ?? session.status}，请稍候…
      </div>
    </div>
  );
}
