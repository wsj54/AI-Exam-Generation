import { useCallback, useEffect, useState } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { formatDateTime } from "@/shared/utils/time";
import {
  IPC_EVENTS,
  call,
  IpcError,
  onEvent,
  onGradingProgress,
  type GradingFinishedPayload,
} from "@/services/ipc";
import { useChatStore } from "@/stores/chat";
import { useNavStore } from "@/stores/nav";
import type {
  ExamDetail,
  GradingItem,
  GradingStartResult,
  PaperDetail,
} from "@/types/ipc";
import { EXAM_STATUS_LABELS, QUESTION_TYPE_LABELS } from "@/features/paper/paperList";
import {
  buildEditedQuestion,
  editFormFromItem,
  type EditQuestionFormState,
} from "./gradingLogic";

interface Props {
  examId: string;
}

/** PG-005 答卷详情（AI-503）：判分结果、待判分重试、改分改题、讨论入口。 */
export default function GradingPage({ examId }: Props) {
  const navigate = useNavStore((state) => state.navigate);
  const toggleDrawer = useNavStore((state) => state.toggleDrawer);
  const setActivePaperId = useChatStore((state) => state.setActivePaperId);
  const online = useOnlineStatus();

  const [detail, setDetail] = useState<ExamDetail | null>(null);
  const [paper, setPaper] = useState<PaperDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // 改分表单
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [adjustMode, setAdjustMode] = useState<"manual" | "ai_regrade">("manual");
  const [adjustScore, setAdjustScore] = useState("");
  const [adjustReason, setAdjustReason] = useState("");

  // 改题表单
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditQuestionFormState | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{
    questionId: string;
    question: Record<string, unknown>;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const exam = await call<ExamDetail>("exam_get", { exam_id: examId });
      setDetail(exam);
      const paperDetail = await call<PaperDetail>("paper_get", {
        paper_id: exam.paper_id,
      });
      setPaper(paperDetail);
      setLoadError(null);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 对话抽屉按本答卷所属试卷归集
  useEffect(() => {
    if (detail?.paper_id) {
      setActivePaperId(detail.paper_id);
    }
  }, [detail?.paper_id, setActivePaperId]);

  // 判分进度与完成事件（ARCH 7.1.3）
  useEffect(() => {
    let alive = true;
    let unlistenProgress: (() => void) | null = null;
    let unlistenFinished: (() => void) | null = null;

    onGradingProgress((payload) => {
      if (alive) {
        setProgress({ done: payload.done, total: payload.total });
      }
    }).then((unlisten) => {
      if (alive) {
        unlistenProgress = unlisten;
      } else {
        unlisten();
      }
    });

    onEvent<GradingFinishedPayload>(IPC_EVENTS.gradingFinished, (payload) => {
      if (alive && payload.exam_id === examId) {
        void load();
      }
    }).then((unlisten) => {
      if (alive) {
        unlistenFinished = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      alive = false;
      unlistenProgress?.();
      unlistenFinished?.();
    };
  }, [examId, load]);

  const status = detail?.status ?? "";

  // 判分中轮询兜底
  useEffect(() => {
    if (status !== "grading") {
      return;
    }
    const timer = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(timer);
  }, [status, load]);

  async function startGrading(immediate: boolean) {
    setActionError(null);
    setNotice(null);
    setBusy(true);
    if (immediate) {
      setProgress(null);
    }
    try {
      await call<GradingStartResult>("grading_start", {
        exam_id: examId,
        immediate,
      });
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function retryGrading() {
    setActionError(null);
    setNotice(null);
    setBusy(true);
    setProgress(null);
    try {
      await call<GradingStartResult>("grading_retry", { exam_id: examId });
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  function openAdjust(item: GradingItem) {
    setActionError(null);
    setEditingId(null);
    setPendingEdit(null);
    setAdjustingId(item.question_id);
    setAdjustMode("manual");
    setAdjustScore(String(item.score));
    setAdjustReason("");
  }

  async function submitAdjust(item: GradingItem) {
    setActionError(null);
    const reason = adjustReason.trim();
    if (reason.length === 0) {
      setActionError("请填写改分原因（改分需保留旧分、新分与原因）");
      return;
    }
    let newScore: number | null = null;
    if (adjustMode === "manual") {
      const parsed = Number(adjustScore);
      if (!Number.isFinite(parsed)) {
        setActionError("请填写有效的新分数");
        return;
      }
      newScore = parsed;
    }

    setBusy(true);
    try {
      await call<GradingItem>("grading_adjust_score", {
        exam_id: examId,
        question_id: item.question_id,
        method: adjustMode,
        new_score: newScore,
        reason,
      });
      setAdjustingId(null);
      setNotice("改分已保存，旧分与新分均已留痕");
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  function openEdit(item: GradingItem) {
    setActionError(null);
    setAdjustingId(null);
    setPendingEdit(null);
    const preview = paper?.content.questions.find(
      (question) => question.id === item.question_id,
    );
    setEditingId(item.question_id);
    setEditForm(
      editFormFromItem(
        preview?.type ?? "short_answer",
        item.max_score,
        preview?.stem ?? "",
        preview?.options,
        item.standard_answer,
        "",
      ),
    );
  }

  function submitEditForm() {
    if (!editingId || !editForm) {
      return;
    }
    setActionError(null);
    const result = buildEditedQuestion(editingId, editForm);
    if ("error" in result) {
      setActionError(result.error);
      return;
    }
    setPendingEdit({ questionId: editingId, question: result.question });
  }

  async function confirmEdit() {
    if (!pendingEdit) {
      return;
    }
    const target = pendingEdit;
    setPendingEdit(null);
    setBusy(true);
    setActionError(null);
    try {
      await call<GradingItem>("grading_edit_question", {
        exam_id: examId,
        question_id: target.questionId,
        question: target.question,
      });
      setEditingId(null);
      setEditForm(null);
      setNotice("改题已保存并按新题重新判分");
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !detail) {
    return (
      <section className="page">
        <p className="page__hint">加载中…</p>
      </section>
    );
  }

  if (loadError !== null || !detail) {
    return (
      <section className="page">
        <header className="page__header">
          <h2>答卷详情</h2>
          <button type="button" onClick={() => navigate({ name: "paperLibrary" })}>
            返回试卷库
          </button>
        </header>
        {loadError !== null && (
          <ErrorNotice error={loadError} onRetry={() => void load()} />
        )}
      </section>
    );
  }

  const notBound = actionError instanceof IpcError && actionError.code === "NO_MODEL_BOUND";

  return (
    <section className="page">
      <header className="page__header">
        <div className="page__title-row">
          <button
            type="button"
            onClick={() =>
              navigate({ name: "paperDetail", paperId: detail.paper_id })
            }
          >
            返回
          </button>
          <h2>答卷详情</h2>
          <span className={`badge badge--${detail.status}`}>
            {EXAM_STATUS_LABELS[detail.status]}
          </span>
        </div>
        <div className="page__actions">
          <button
            type="button"
            disabled={detail.status !== "graded"}
            title={
              detail.status !== "graded"
                ? "判分结束后才能与 AI 讨论"
                : undefined
            }
            onClick={toggleDrawer}
          >
            与 AI 讨论
          </button>
        </div>
      </header>

      <section className="meta-grid" aria-label="答卷信息">
        <span>试卷：{detail.paper_name}</span>
        <span>开始时间：{formatDateTime(detail.started_at)}</span>
        <span>交卷时间：{formatDateTime(detail.submitted_at)}</span>
        <span>
          总分：
          {detail.total_score === null ? "—" : detail.total_score}
        </span>
      </section>

      {actionError !== null && (
        <div className="generation-error">
          <ErrorNotice error={actionError} />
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
      {notice !== null && (
        <p className="settings-notice" role="status">
          {notice}
        </p>
      )}

      {detail.status === "submitted" && (
        <section className="settings-section">
          <h3>该答卷尚未算分</h3>
          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={() => void startGrading(true)}
              disabled={busy || !online}
              title={!online ? "网络不可用，暂不能立即算分" : undefined}
            >
              立即算分
            </button>
            <button
              type="button"
              onClick={() => void startGrading(false)}
              disabled={busy}
            >
              稍后补算（转待判分）
            </button>
          </div>
        </section>
      )}

      {detail.status === "grading" && (
        <section className="settings-section">
          <h3>判分中…</h3>
          <p role="status">
            {progress ? `已判 ${progress.done} / ${progress.total} 题` : "正在判分"}
          </p>
          <p className="page__hint">判分完成后展示每题得分、标准答案与判分理由。</p>
        </section>
      )}

      {detail.status === "pending" && (
        <section className="settings-section">
          <h3>待判分</h3>
          <p className="banner banner--warn" role="alert">
            判分未完成（判分调用失败或选择了稍后补算）。待判分期间不展示答案与判分理由，
            作答期 AI 护栏不解除。
          </p>
          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={() => void retryGrading()}
              disabled={busy || !online}
              title={!online ? "网络不可用，暂不能重试判分" : undefined}
            >
              手动重试判分
            </button>
          </div>
        </section>
      )}

      {detail.status === "graded" && (
        <>
          <section className="grade-summary">
            <span className="page__meta">总分</span>
            <strong className="grade-summary__score">{detail.total_score}</strong>
            <span className="page__meta">/ {paper?.total_score ?? "—"} 分</span>
          </section>

          <ol className="grade-items">
            {detail.items.map((item) => {
              const question = paper?.content.questions.find(
                (candidate) => candidate.id === item.question_id,
              );
              const order = paper
                ? paper.content.questions.findIndex(
                    (candidate) => candidate.id === item.question_id,
                  ) + 1
                : 0;
              return (
                <li key={item.question_id} className="grade-item">
                  <div className="grade-item__head">
                    <strong>
                      {order > 0 ? `第 ${order} 题` : item.question_id}
                    </strong>
                    {question && (
                      <span className="badge">
                        {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                      </span>
                    )}
                    <span className="grade-item__score">
                      {item.score} / {item.max_score} 分
                    </span>
                  </div>

                  {question && (
                    <p className="grade-item__stem">{question.stem}</p>
                  )}

                  <p className="grade-item__line">
                    <span className="grade-item__label">标准答案：</span>
                    {item.standard_answer}
                  </p>
                  <p className="grade-item__line">
                    <span className="grade-item__label">判分理由：</span>
                    {item.reasoning}
                  </p>

                  {item.adjustments.length > 0 && (
                    <ul className="adjust-list">
                      {item.adjustments.map((change, index) => (
                        <li key={`${change.created_at}-${index}`}>
                          <span className="badge">
                            {change.method === "ai_regrade" ? "AI 重判" : "手动改分"}
                          </span>
                          <span>
                            {change.old_score} → {change.new_score} 分
                          </span>
                          {change.reason && <span>{change.reason}</span>}
                          <span className="page__meta">
                            {formatDateTime(change.created_at)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {adjustingId !== item.question_id &&
                    editingId !== item.question_id && (
                      <div className="page__actions">
                        <button
                          type="button"
                          onClick={() => openAdjust(item)}
                          disabled={busy}
                        >
                          改分
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(item)}
                          disabled={busy}
                        >
                          改题
                        </button>
                      </div>
                    )}

                  {adjustingId === item.question_id && (
                    <div className="settings-form">
                      <h4>改分</h4>
                      <div className="settings-form__purposes">
                        <label className="checkbox">
                          <input
                            type="radio"
                            name={`adjust-${item.question_id}`}
                            checked={adjustMode === "manual"}
                            onChange={() => setAdjustMode("manual")}
                          />
                          直接指定新分数
                        </label>
                        <label className="checkbox">
                          <input
                            type="radio"
                            name={`adjust-${item.question_id}`}
                            checked={adjustMode === "ai_regrade"}
                            onChange={() => setAdjustMode("ai_regrade")}
                          />
                          AI 按说明重判
                        </label>
                      </div>

                      {adjustMode === "manual" && (
                        <label className="field">
                          <span>新分数（0～{item.max_score}）</span>
                          <input
                            type="number"
                            min={0}
                            max={item.max_score}
                            step="0.5"
                            value={adjustScore}
                            onChange={(e) => setAdjustScore(e.target.value)}
                          />
                        </label>
                      )}
                      <label className="field">
                        <span>
                          {adjustMode === "manual" ? "改分原因" : "重判说明（说明给分或扣分理由）"}
                        </span>
                        <input
                          type="text"
                          value={adjustReason}
                          onChange={(e) => setAdjustReason(e.target.value)}
                        />
                      </label>
                      <div className="page__actions">
                        <button
                          type="button"
                          className="button--primary"
                          onClick={() => void submitAdjust(item)}
                          disabled={busy || (adjustMode === "ai_regrade" && !online)}
                        >
                          保存改分
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdjustingId(null)}
                          disabled={busy}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}

                  {editingId === item.question_id && editForm && (
                    <div className="settings-form">
                      <h4>改题（旧题不保留，按新题重新判分）</h4>
                      <label className="field">
                        <span>题型</span>
                        <select
                          value={editForm.type}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              type: e.target.value as EditQuestionFormState["type"],
                            })
                          }
                        >
                          <option value="single_choice">单选题</option>
                          <option value="fill_in_blank">填空题</option>
                          <option value="short_answer">简答题</option>
                          <option value="essay">论述题</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>分值</span>
                        <input
                          type="number"
                          min={0.5}
                          step="0.5"
                          value={editForm.score}
                          onChange={(e) =>
                            setEditForm({ ...editForm, score: e.target.value })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>题干</span>
                        <textarea
                          className="exam-textarea"
                          rows={3}
                          value={editForm.stem}
                          onChange={(e) =>
                            setEditForm({ ...editForm, stem: e.target.value })
                          }
                        />
                      </label>
                      {editForm.type === "single_choice" && (
                        <label className="field">
                          <span>选项（每行一个）</span>
                          <textarea
                            className="exam-textarea"
                            rows={4}
                            value={editForm.optionsText}
                            onChange={(e) =>
                              setEditForm({ ...editForm, optionsText: e.target.value })
                            }
                          />
                        </label>
                      )}
                      <label className="field">
                        <span>
                          {editForm.type === "fill_in_blank"
                            ? "答案（每行一个，与题干空位一一对应）"
                            : "标准答案"}
                        </span>
                        <textarea
                          className="exam-textarea"
                          rows={3}
                          value={editForm.answerText}
                          onChange={(e) =>
                            setEditForm({ ...editForm, answerText: e.target.value })
                          }
                        />
                      </label>
                      {(editForm.type === "short_answer" ||
                        editForm.type === "essay") && (
                        <label className="field">
                          <span>评分标准</span>
                          <textarea
                            className="exam-textarea"
                            rows={3}
                            value={editForm.criteriaText}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                criteriaText: e.target.value,
                              })
                            }
                          />
                        </label>
                      )}
                      <div className="page__actions">
                        <button
                          type="button"
                          className="button--primary"
                          onClick={submitEditForm}
                          disabled={busy}
                        >
                          保存改题
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditForm(null);
                          }}
                          disabled={busy}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}

      {pendingEdit && (
        <ConfirmDialog
          title="确认改题"
          message="改题将按新题目重新判分，旧题不保留（仅影响本次答卷，不修改原试卷）。确认继续？"
          confirmText="确认改题"
          onConfirm={() => void confirmEdit()}
          onCancel={() => setPendingEdit(null)}
        />
      )}
    </section>
  );
}
