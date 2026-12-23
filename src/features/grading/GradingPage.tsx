import { useCallback, useEffect, useState } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import Toast from "@/shared/components/Toast";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { durationMinutes, formatDateTime } from "@/shared/utils/time";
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
import {
  EXAM_STATUS_LABELS,
  EXAM_STATUS_TAGS,
  QUESTION_TYPE_LABELS,
} from "@/features/paper/paperList";
import {
  buildEditedQuestion,
  editFormFromItem,
  type EditQuestionFormState,
} from "./gradingLogic";

interface Props {
  examId: string;
}

function formatAnswer(raw: unknown): string {
  if (raw === null || raw === undefined) {
    return "（未作答）";
  }
  if (typeof raw === "string") {
    return raw.trim().length > 0 ? raw : "（未作答）";
  }
  if (Array.isArray(raw)) {
    const parts = raw.map((item) =>
      typeof item === "string" ? item.trim() : String(item ?? ""),
    );
    return parts.some((item) => item.length > 0)
      ? parts.join(" / ")
      : "（未作答）";
  }
  return String(raw);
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
      setNotice("已改分：旧分与新分均已保留");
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
      setNotice("已改题并按新题重新判分");
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !detail) {
    return (
      <div className="card grade-progress reveal">
        <div className="spinner" />
        加载中…
      </div>
    );
  }

  if (loadError !== null || !detail) {
    return (
      <>
        <button
          type="button"
          className="back-link reveal"
          onClick={() => navigate({ name: "paperLibrary" })}
        >
          <Icon name="arrow-left" />
          返回试卷库
        </button>
        <div className="card card-pad reveal">
          <div className="empty">
            <Icon name="file-text" />
            <b>未找到该答卷</b>
            <span>链接可能已失效，请从试卷详情的答卷历史进入。</span>
          </div>
          {loadError !== null && (
            <ErrorNotice error={loadError} onRetry={() => void load()} />
          )}
        </div>
      </>
    );
  }

  const notBound =
    actionError instanceof IpcError && actionError.code === "NO_MODEL_BOUND";
  const duration = durationMinutes(detail.started_at, detail.submitted_at);
  const metaSpans = (
    <>
      <span>
        交卷时间：{detail.submitted_at ? formatDateTime(detail.submitted_at) : "—"}
      </span>
      <span>用时：{duration === null ? "—" : `${duration} 分钟`}</span>
      <span>
        <span className={`tag ${EXAM_STATUS_TAGS[detail.status]}`}>
          {EXAM_STATUS_LABELS[detail.status]}
        </span>
      </span>
    </>
  );

  return (
    <>
      <button
        type="button"
        className="back-link reveal"
        onClick={() =>
          navigate({ name: "paperDetail", paperId: detail.paper_id })
        }
      >
        <Icon name="arrow-left" />
        返回试卷详情
      </button>

      {actionError !== null && (
        <div>
          <ErrorNotice error={actionError} />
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
      {notice !== null && <Toast message={notice} onDone={() => setNotice(null)} />}

      {detail.status === "submitted" && (
        <div className="card reveal">
          <div className="pending-hero">
            <Icon name="file-text" />
            <h3>该答卷尚未算分</h3>
            <p>交卷后尚未选择算分时机。可立即算分，或稍后补算（转待判分，答案不变）。</p>
            <div className="page-actions" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void startGrading(true)}
                disabled={busy || !online}
                title={!online ? "网络不可用，暂不能立即算分" : undefined}
              >
                <Icon name="refresh" />
                立即算分
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void startGrading(false)}
                disabled={busy}
              >
                稍后补算（转待判分）
              </button>
            </div>
          </div>
        </div>
      )}

      {detail.status === "grading" && (
        <>
          <div className="card score-hero reveal">
            <div className="score-num">
              ··<small> / {paper?.total_score ?? "—"}</small>
            </div>
            <div className="score-meta">{metaSpans}</div>
          </div>
          <div className="card grade-progress reveal" style={{ animationDelay: "60ms" }}>
            <div className="spinner" />
            {progress
              ? `正在判分：已判 ${progress.done} / ${progress.total} 题…`
              : "正在判分：客观题规则判分 → 主观题 AI 判分…"}
          </div>
        </>
      )}

      {detail.status === "pending" && (
        <div className="card reveal">
          <div className="pending-hero">
            <Icon name="alert" />
            <h3>该答卷待判分</h3>
            <p>
              判分失败或选择了稍后补算。补算不改变已保存的答案；判分结束前不展示答案与理由，AI 讨论不可用。
            </p>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void retryGrading()}
                disabled={busy || !online}
                title={!online ? "网络不可用，暂不能重试判分" : undefined}
              >
                <Icon name="refresh" />
                立即补算
              </button>
            </div>
          </div>
        </div>
      )}

      {detail.status === "graded" && (
        <>
          <div className="card score-hero reveal">
            <div className="score-num">
              {detail.total_score === null ? "—" : detail.total_score}
              <small> / {paper?.total_score ?? "—"}</small>
            </div>
            <div className="score-meta">{metaSpans}</div>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginLeft: "auto" }}
              onClick={toggleDrawer}
            >
              <Icon name="sparkles" />
              AI 讨论复盘
            </button>
          </div>

          {detail.items.map((item, itemIndex) => {
            const question = paper?.content.questions.find(
              (candidate) => candidate.id === item.question_id,
            );
            const order = paper
              ? paper.content.questions.findIndex(
                  (candidate) => candidate.id === item.question_id,
                ) + 1
              : 0;
            const scoreCls =
              "qr-score" +
              (item.score >= item.max_score
                ? " full"
                : item.score <= 0
                  ? " zero"
                  : "");
            const myAnswer = formatAnswer(detail.answers[item.question_id]);

            return (
              <div
                key={item.question_id}
                className="card q-result reveal"
                style={{
                  animationDelay: `${60 + Math.min(itemIndex * 40, 400)}ms`,
                }}
              >
                <div className="qr-head">
                  <div className="q-no">{order > 0 ? order : "·"}</div>
                  {question && (
                    <span className="tag t-primary">
                      {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                    </span>
                  )}
                  <span className="tag t-mute">满分 {item.max_score} 分</span>
                  <div className={scoreCls}>
                    {item.score}/{item.max_score}
                  </div>
                </div>

                {question && <p className="q-stem">{question.stem}</p>}

                <div className="qr-section">
                  <b>我的答案</b>
                  <div className="val">{myAnswer}</div>
                </div>
                <div className="qr-section">
                  <b>标准答案</b>
                  <div className="val">{item.standard_answer || "—"}</div>
                </div>
                <div className="qr-section">
                  <b>判分理由</b>
                  <div className="val reason">{item.reasoning || "—"}</div>
                </div>

                {item.adjustments.length > 0 && (
                  <div className="score-history">
                    <b>改分历史</b>
                    {item.adjustments.map((change, index) => (
                      <div
                        key={`${change.created_at}-${index}`}
                        className="sh-row"
                      >
                        <Icon name="history" />
                        <span>
                          {change.old_score} 分 → {change.new_score} 分 ·{" "}
                          {change.method === "ai_regrade" ? "AI 重判" : "手动改分"}
                          {change.reason ? `：${change.reason}` : ""} ·{" "}
                          {formatDateTime(change.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {adjustingId !== item.question_id &&
                  editingId !== item.question_id && (
                    <div className="qr-ops">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openAdjust(item)}
                        disabled={busy}
                      >
                        <Icon name="pencil" />
                        改分
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openEdit(item)}
                        disabled={busy}
                      >
                        <Icon name="file-text" />
                        改题
                      </button>
                    </div>
                  )}

                {adjustingId === item.question_id && (
                  <div className="qr-form">
                    <div className="field">
                      <label>改分方式</label>
                      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                        <label className="check-line" style={{ marginBottom: 0 }}>
                          <input
                            type="radio"
                            name={`adjust-${item.question_id}`}
                            checked={adjustMode === "manual"}
                            onChange={() => setAdjustMode("manual")}
                          />
                          直接指定新分数
                        </label>
                        <label className="check-line" style={{ marginBottom: 0 }}>
                          <input
                            type="radio"
                            name={`adjust-${item.question_id}`}
                            checked={adjustMode === "ai_regrade"}
                            onChange={() => setAdjustMode("ai_regrade")}
                          />
                          AI 按说明重判
                        </label>
                      </div>
                    </div>

                    {adjustMode === "manual" && (
                      <div className="field">
                        <label htmlFor={`adjust-score-${item.question_id}`}>
                          新分数（0～{item.max_score}）
                        </label>
                        <input
                          id={`adjust-score-${item.question_id}`}
                          className="input"
                          type="number"
                          min={0}
                          max={item.max_score}
                          step="0.5"
                          value={adjustScore}
                          onChange={(e) => setAdjustScore(e.target.value)}
                        />
                      </div>
                    )}
                    <div className="field">
                      <label htmlFor={`adjust-reason-${item.question_id}`}>
                        {adjustMode === "manual"
                          ? "改分原因"
                          : "重判说明（说明给分或扣分理由）"}
                      </label>
                      <input
                        id={`adjust-reason-${item.question_id}`}
                        className="input"
                        type="text"
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                      />
                    </div>
                    <div className="page-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void submitAdjust(item)}
                        disabled={busy || (adjustMode === "ai_regrade" && !online)}
                      >
                        保存改分
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setAdjustingId(null)}
                        disabled={busy}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                {editingId === item.question_id && editForm && (
                  <div className="qr-form">
                    <div className="section-title">
                      改题（旧题不保留，按新题重新判分）
                    </div>
                    <div className="form-grid">
                      <div className="field">
                        <label htmlFor={`edit-type-${item.question_id}`}>题型</label>
                        <select
                          id={`edit-type-${item.question_id}`}
                          className="input"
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
                      </div>
                      <div className="field">
                        <label htmlFor={`edit-score-${item.question_id}`}>分值</label>
                        <input
                          id={`edit-score-${item.question_id}`}
                          className="input"
                          type="number"
                          min={0.5}
                          step="0.5"
                          value={editForm.score}
                          onChange={(e) =>
                            setEditForm({ ...editForm, score: e.target.value })
                          }
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor={`edit-stem-${item.question_id}`}>题干</label>
                      <textarea
                        id={`edit-stem-${item.question_id}`}
                        className="input"
                        rows={3}
                        value={editForm.stem}
                        onChange={(e) =>
                          setEditForm({ ...editForm, stem: e.target.value })
                        }
                      />
                    </div>
                    {editForm.type === "single_choice" && (
                      <div className="field">
                        <label htmlFor={`edit-options-${item.question_id}`}>
                          选项（每行一个）
                        </label>
                        <textarea
                          id={`edit-options-${item.question_id}`}
                          className="input"
                          rows={4}
                          value={editForm.optionsText}
                          onChange={(e) =>
                            setEditForm({ ...editForm, optionsText: e.target.value })
                          }
                        />
                      </div>
                    )}
                    <div className="field">
                      <label htmlFor={`edit-answer-${item.question_id}`}>
                        {editForm.type === "fill_in_blank"
                          ? "答案（每行一个，与题干空位一一对应）"
                          : "标准答案"}
                      </label>
                      <textarea
                        id={`edit-answer-${item.question_id}`}
                        className="input"
                        rows={3}
                        value={editForm.answerText}
                        onChange={(e) =>
                          setEditForm({ ...editForm, answerText: e.target.value })
                        }
                      />
                    </div>
                    {(editForm.type === "short_answer" ||
                      editForm.type === "essay") && (
                      <div className="field">
                        <label htmlFor={`edit-criteria-${item.question_id}`}>
                          评分标准
                        </label>
                        <textarea
                          id={`edit-criteria-${item.question_id}`}
                          className="input"
                          rows={3}
                          value={editForm.criteriaText}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              criteriaText: e.target.value,
                            })
                          }
                        />
                      </div>
                    )}
                    <div className="page-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={submitEditForm}
                        disabled={busy}
                      >
                        保存改题
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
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
              </div>
            );
          })}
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
    </>
  );
}
