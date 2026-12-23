import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import Modal from "@/shared/components/Modal";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { formatRemaining } from "@/shared/utils/time";
import { call, IpcError } from "@/services/ipc";
import { useExamStore } from "@/stores/exam";
import { useNavStore } from "@/stores/nav";
import type {
  DraftSaved,
  ExamSession,
  GradingStartResult,
  PaperDetail,
  QuestionPreview,
  SettingsSnapshot,
} from "@/types/ipc";
import { EXAM_STATUS_LABELS, QUESTION_TYPE_LABELS } from "@/features/paper/paperList";
import {
  GUARDRAIL_HINT,
  answeredCount,
  countBlanks,
  fillValues,
  isCountdownWarning,
  listenRemaining,
  optionValue,
} from "./examLogic";

interface Props {
  paperId: string;
}

type SaveState = "idle" | "saving" | "saved" | "error";

function assetUrl(path: string): string {
  try {
    return convertFileSrc(path);
  } catch {
    // 非 Tauri 环境（如纯浏览器预览）下退回原路径
    return path;
  }
}

/**
 * PG-004 作答页（全屏专注视图，TASK-402）：
 * 计时、草稿自动保存、图片与听力题、护栏提示常驻、提前交卷二次确认、交卷后算分选择。
 */
export default function ExamPage({ paperId }: Props) {
  const navigate = useNavStore((state) => state.navigate);
  const toggleDrawer = useNavStore((state) => state.toggleDrawer);
  const online = useOnlineStatus();

  const session = useExamStore((state) => state.session);
  const paper = useExamStore((state) => state.paper);
  const imageMaxWidth = useExamStore((state) => state.imageMaxWidth);
  const defaultListenPlays = useExamStore((state) => state.defaultListenPlays);
  const setSession = useExamStore((state) => state.setSession);
  const setPaper = useExamStore((state) => state.setPaper);
  const setImageMaxWidth = useExamStore((state) => state.setImageMaxWidth);
  const setDefaultListenPlays = useExamStore((state) => state.setDefaultListenPlays);
  const resetExam = useExamStore((state) => state.reset);

  const [loading, setLoading] = useState(true);
  const [startError, setStartError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const [draftExists, setDraftExists] = useState(false);
  const [restartConfirm, setRestartConfirm] = useState(false);
  const [submitConfirm, setSubmitConfirm] = useState(false);
  const [exitConfirm, setExitConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [gradingBusy, setGradingBusy] = useState(false);

  const [remaining, setRemaining] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [listenUsage, setListenUsage] = useState<Record<string, number>>({});
  const [draftStatus, setDraftStatus] = useState<SaveState>("idle");

  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const autoSubmittedRef = useRef(false);
  const skipDraftRef = useRef(true);

  const startExam = useCallback(
    async (strategy?: "continue" | "restart") => {
      setStartError(null);
      try {
        const next = await call<ExamSession>("exam_start", {
          paper_id: paperId,
          strategy: strategy ?? null,
        });
        setSession(next);
        setDraftExists(false);
      } catch (err) {
        if (err instanceof IpcError && err.code === "DRAFT_EXISTS") {
          setDraftExists(true);
        } else {
          setStartError(err);
        }
      }
    },
    [paperId, setSession],
  );

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setLoading(true);
      setStartError(null);
      setDraftExists(false);
      try {
        const [paperDetail, snapshot] = await Promise.all([
          call<PaperDetail>("paper_get", { paper_id: paperId }),
          call<SettingsSnapshot>("settings_get"),
        ]);
        if (cancelled) {
          return;
        }
        setPaper(paperDetail);
        setImageMaxWidth(snapshot.settings.image_max_width);
        setDefaultListenPlays(snapshot.settings.listen_default_plays);
        await startExam();
      } catch (err) {
        if (!cancelled) {
          setStartError(err);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      resetExam();
    };
  }, [paperId, resetExam, setDefaultListenPlays, setImageMaxWidth, setPaper, startExam]);

  const examId = session?.exam_id ?? null;

  // 会话变化（新开/恢复/重新开始）时同步本地状态
  useEffect(() => {
    if (!session) {
      return;
    }
    setRemaining(session.remaining_seconds);
    setAnswers(session.answers ?? {});
    setListenUsage((session.listen_usage ?? {}) as Record<string, number>);
    setDraftStatus("idle");
    autoSubmittedRef.current = false;
    skipDraftRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);

  const answering = session?.status === "answering";

  // 倒计时（进入页面即开始，不可暂停）
  useEffect(() => {
    if (!session || session.status !== "answering") {
      return;
    }
    const timer = window.setInterval(() => {
      setRemaining((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [examId, answering, session]);

  const doSubmit = useCallback(
    async (mode: "manual" | "auto") => {
      if (!session) {
        return;
      }
      setSubmitting(true);
      setActionError(null);
      try {
        const updated = await call<ExamSession>("exam_submit", {
          exam_id: session.exam_id,
          mode,
        });
        setSession(updated);
        setSubmitConfirm(false);
      } catch (err) {
        setActionError(err);
        autoSubmittedRef.current = false;
      } finally {
        setSubmitting(false);
      }
    },
    [session, setSession],
  );

  // 时间到自动交卷（FR-013 / BR-015）
  useEffect(() => {
    if (
      session &&
      session.status === "answering" &&
      remaining <= 0 &&
      session.remaining_seconds > 0 &&
      !autoSubmittedRef.current
    ) {
      autoSubmittedRef.current = true;
      void doSubmit("auto");
    }
  }, [remaining, session, doSubmit]);

  // 草稿自动保存（FR-015）：600ms 防抖，失败提示「草稿未保存」
  useEffect(() => {
    if (!session || session.status !== "answering") {
      return;
    }
    if (skipDraftRef.current) {
      skipDraftRef.current = false;
      return;
    }
    const saveExamId = session.exam_id;
    const timer = window.setTimeout(async () => {
      setDraftStatus("saving");
      try {
        await call<DraftSaved>("exam_save_draft", {
          exam_id: saveExamId,
          answers,
          listen_usage: listenUsage,
        });
        setDraftStatus("saved");
      } catch {
        setDraftStatus("error");
      }
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers]);

  function updateAnswer(questionId: string, value: unknown) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  }

  function updateFill(question: QuestionPreview, index: number, value: string) {
    const blanks = Math.max(1, countBlanks(question.stem));
    const next = fillValues(answers, question.id, blanks);
    next[index] = value;
    updateAnswer(question.id, next);
  }

  async function handlePlayListen(question: QuestionPreview) {
    if (!session || !question.media) {
      return;
    }
    const key = question.media.path;
    const maxPlays = paper?.listen_max_plays ?? defaultListenPlays;
    if ((listenUsage[key] ?? 0) >= maxPlays) {
      return;
    }
    setActionError(null);
    try {
      const updated = await call<ExamSession>("exam_play_listen", {
        exam_id: session.exam_id,
        audio_key: key,
      });
      setSession(updated);
      setListenUsage((updated.listen_usage ?? {}) as Record<string, number>);
      const audio = audioRefs.current[key];
      if (audio) {
        audio.currentTime = 0;
        try {
          await audio.play();
        } catch {
          // WebView 阻止播放或文件缺失时已计数，不额外报错打断作答
        }
      }
    } catch (err) {
      setActionError(err);
    }
  }

  // 交卷后算分选择（FR-021）：立即算分 / 稍后补算（转待判分）
  async function chooseGrading(immediate: boolean) {
    if (!session) {
      return;
    }
    setActionError(null);
    setGradingBusy(true);
    try {
      await call<GradingStartResult>("grading_start", {
        exam_id: session.exam_id,
        immediate,
      });
      if (immediate) {
        navigate({ name: "grading", examId: session.exam_id });
      } else {
        navigate({ name: "paperDetail", paperId });
      }
    } catch (err) {
      setActionError(err);
    } finally {
      setGradingBusy(false);
    }
  }

  const backToDetail = () => navigate({ name: "paperDetail", paperId });

  if (loading && !paper) {
    return (
      <div className="exam-body">
        <div className="card grade-progress reveal">
          <div className="spinner" />
          加载中…
        </div>
      </div>
    );
  }

  if (startError !== null) {
    return (
      <div className="exam-body">
        <button type="button" className="back-link reveal" onClick={backToDetail}>
          <Icon name="arrow-left" />
          返回试卷详情
        </button>
        <ErrorNotice error={startError} onRetry={() => void startExam()} />
      </div>
    );
  }

  if (draftExists) {
    return (
      <>
        <div className="exam-body">
          <button type="button" className="back-link reveal" onClick={backToDetail}>
            <Icon name="arrow-left" />
            返回试卷详情
          </button>
          <div className="card card-pad reveal">
            <div className="empty">
              <Icon name="file-text" />
              <b>存在未完成的作答</b>
              <span>请选择继续上次作答，或放弃草稿重新开始。</span>
            </div>
          </div>
        </div>
        <Modal
          title="存在未完成的作答"
          onClose={backToDetail}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setRestartConfirm(true)}
              >
                放弃草稿、重新开始
              </button>
              <button type="button" className="btn btn-ghost" onClick={backToDetail}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void startExam("continue")}
              >
                继续上次作答
              </button>
            </>
          }
        >
          <div className="confirm-text">
            该试卷有进行中的草稿，计时自开始作答起持续计算（关闭程序也不暂停）。可继续上次作答，或放弃草稿重新开始。
          </div>
        </Modal>
        {restartConfirm && (
          <ConfirmDialog
            title="放弃草稿"
            message="放弃后草稿与已用听力次数将被清除，不可恢复。确认放弃并重新开始？"
            confirmText="放弃并重新开始"
            danger
            onConfirm={() => {
              setRestartConfirm(false);
              void startExam("restart");
            }}
            onCancel={() => setRestartConfirm(false)}
          />
        )}
      </>
    );
  }

  if (!paper || !session) {
    return (
      <div className="exam-body">
        <div className="card grade-progress reveal">
          <div className="spinner" />
          加载中…
        </div>
      </div>
    );
  }

  // 已交卷（含超时恢复自动交卷）/ 判分中 / 待判分 / 已判分
  if (session.status !== "answering") {
    const notBound =
      actionError instanceof IpcError && actionError.code === "NO_MODEL_BOUND";
    return (
      <div className="exam-body">
        <button type="button" className="back-link reveal" onClick={backToDetail}>
          <Icon name="arrow-left" />
          返回试卷详情
        </button>

        {session.status === "submitted" ? (
          <div className="card reveal">
            <div className="pending-hero">
              <Icon name="check" />
              <h3>答案已锁定</h3>
              <p>请选择算分方式：立即算分，或稍后补算（答案不变）。</p>

              {!online && (
                <div className="exam-banner" style={{ textAlign: "left" }} role="note">
                  <Icon name="alert" />
                  <span>
                    网络不可用：交卷已保存，交卷后仅能转待判分；网络恢复后可补算。
                  </span>
                </div>
              )}
              {actionError !== null && (
                <div style={{ textAlign: "left" }}>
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

              <div className="page-actions" style={{ justifyContent: "center" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!online || gradingBusy}
                  title={!online ? "网络不可用，暂不能立即算分" : undefined}
                  onClick={() => void chooseGrading(true)}
                >
                  {gradingBusy ? "处理中…" : "立即算分"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={gradingBusy}
                  onClick={() => void chooseGrading(false)}
                >
                  稍后补算
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="card card-pad reveal">
            <div className="section-title">
              <Icon name="history" /> 作答已结束 ·{" "}
              {EXAM_STATUS_LABELS[session.status]}
            </div>
            <p className="page-sub" style={{ marginBottom: 14 }}>
              答案已锁定，不能修改。
            </p>
            <div className="page-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  navigate({ name: "grading", examId: session.exam_id })
                }
              >
                查看答卷
              </button>
              <button type="button" className="btn btn-ghost" onClick={backToDetail}>
                返回试卷详情
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const questions = paper.content.questions;
  const missing = new Set([
    ...(paper.missing_resources ?? []),
    ...(session.missing_resources ?? []),
  ]);
  const maxPlays = paper.listen_max_plays ?? defaultListenPlays;
  const draftText =
    draftStatus === "saving"
      ? "保存中…"
      : draftStatus === "saved"
        ? "草稿已保存"
        : draftStatus === "error"
          ? "草稿未保存"
          : "";

  function renderAnswerInput(question: QuestionPreview) {
    switch (question.type) {
      case "single_choice":
        return (
          <div className="opts" role="radiogroup">
            {(question.options ?? []).map((option, index) => {
              const value = optionValue(option, index);
              const checked = answers[question.id] === value;
              const display = option.replace(/^[A-Za-z]\s*[.、．:：)）]\s*/, "");
              return (
                <label
                  key={`${question.id}-${index}`}
                  className={checked ? "opt checked" : "opt"}
                >
                  <input
                    type="radio"
                    name={`question-${question.id}`}
                    checked={checked}
                    onChange={() => updateAnswer(question.id, value)}
                  />
                  <span className="opt-key">
                    {String.fromCharCode(65 + index)}.
                  </span>
                  <span>{display}</span>
                </label>
              );
            })}
          </div>
        );
      case "short_answer":
      case "essay": {
        const value =
          typeof answers[question.id] === "string"
            ? (answers[question.id] as string)
            : "";
        return (
          <textarea
            className="input"
            rows={5}
            value={value}
            placeholder="在此作答…"
            onChange={(e) => updateAnswer(question.id, e.target.value)}
          />
        );
      }
      default:
        return null;
    }
  }

  return (
    <>
      <div className="exam-top">
        <div className="exam-top-inner">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setExitConfirm(true)}
            aria-label="退出作答"
            title="退出作答"
          >
            <Icon name="chevron-left" />
          </button>
          <div className="exam-title">{paper.name}</div>
          <span
            className="exam-progress"
            style={draftStatus === "error" ? { color: "var(--danger)" } : undefined}
          >
            已答 {answeredCount(questions, answers)}/{questions.length} 题
            {draftText ? ` · ${draftText}` : ""}
          </span>
          <div className={isCountdownWarning(remaining) ? "exam-timer warn" : "exam-timer"}>
            <Icon name="clock" />
            <span className="tt">{formatRemaining(remaining)}</span>
            <span className="tl">剩余</span>
          </div>
        </div>
      </div>

      <div className="exam-body">
        {!online && (
          <div className="exam-banner" role="note">
            <Icon name="alert" />
            <span>
              网络不可用：AI 对话暂不可用；作答、听力与草稿保存不受影响，交卷后仅能转待判分。
            </span>
          </div>
        )}
        <div className="exam-banner reveal">
          <Icon name="shield" />
          <span>
            {GUARDRAIL_HINT} 点击右下角助手按钮提问。
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={toggleDrawer}
            disabled={!online}
            title={!online ? "网络不可用，AI 暂不可用" : undefined}
          >
            <Icon name="sparkles" />
            唤起 AI 助手
          </button>
        </div>
        {actionError !== null && <ErrorNotice error={actionError} />}

        {questions.map((question, index) => {
          const media = question.media ?? null;
          const mediaMissing = media !== null && missing.has(media.path);
          const used = media ? (listenUsage[media.path] ?? 0) : 0;
          const blanks = Math.max(1, countBlanks(question.stem));
          const values = fillValues(answers, question.id, blanks);
          const parts = question.stem.split(/[_＿]{2,}/);

          return (
            <div
              key={question.id}
              className="card q-card reveal"
              style={{ animationDelay: `${Math.min(index * 40, 400)}ms` }}
            >
              <div className="q-head">
                <span className="q-no">{index + 1}</span>
                <span className="tag t-mute">
                  {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                </span>
                <span className="q-score">{question.score} 分</span>
              </div>

              {media && media.kind === "audio" && (
                mediaMissing ? (
                  <div className="missing-tip">
                    <Icon name="alert" />
                    <span>音频资源缺失，无法播放：{media.path}</span>
                  </div>
                ) : (
                  <div className="listen-bar">
                    <audio
                      ref={(el) => {
                        audioRefs.current[media.path] = el;
                      }}
                      src={assetUrl(media.path)}
                      preload="none"
                    />
                    <button
                      type="button"
                      className="listen-play"
                      onClick={() => void handlePlayListen(question)}
                      disabled={used >= maxPlays}
                      aria-label="播放听力材料"
                    >
                      <Icon name="play" />
                    </button>
                    <span className="listen-info">
                      <b>听力材料</b> · 手动播放
                    </span>
                    <span
                      className={
                        used >= maxPlays ? "listen-count used-up" : "listen-count"
                      }
                    >
                      {used >= maxPlays
                        ? "已达上限"
                        : `剩余播放次数 ${listenRemaining(maxPlays, used)} / ${maxPlays}`}
                    </span>
                  </div>
                )
              )}

              {question.type === "fill_in_blank" ? (
                parts.length > 1 ? (
                  <div className="q-stem fill-row">
                    {parts.map((part, partIndex) => (
                      <Fragment key={`${question.id}-part-${partIndex}`}>
                        <span>{part}</span>
                        {partIndex < parts.length - 1 && (
                          <input
                            className="input"
                            type="text"
                            value={values[partIndex] ?? ""}
                            placeholder={`第 ${partIndex + 1} 空`}
                            aria-label={`第 ${partIndex + 1} 空`}
                            onChange={(e) =>
                              updateFill(question, partIndex, e.target.value)
                            }
                          />
                        )}
                      </Fragment>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="q-stem">{question.stem}</div>
                    <div className="fill-row">
                      {values.map((value, blankIndex) => (
                        <input
                          key={`${question.id}-blank-${blankIndex}`}
                          className="input"
                          type="text"
                          value={value}
                          placeholder={`第 ${blankIndex + 1} 空`}
                          aria-label={`第 ${blankIndex + 1} 空`}
                          onChange={(e) =>
                            updateFill(question, blankIndex, e.target.value)
                          }
                        />
                      ))}
                    </div>
                  </>
                )
              ) : (
                <>
                  <div className="q-stem">{question.stem}</div>
                  {media && media.kind === "image" &&
                    (mediaMissing ? (
                      <div className="missing-tip">
                        <Icon name="alert" />
                        <span>图片资源缺失，无法显示：{media.path}</span>
                      </div>
                    ) : (
                      <figure
                        className="q-figure"
                        style={{ maxWidth: imageMaxWidth }}
                      >
                        <img
                          src={assetUrl(media.path)}
                          alt={media.note || "题目图片"}
                          style={{ maxWidth: "100%", display: "block" }}
                        />
                        {media.note && <figcaption>{media.note}</figcaption>}
                      </figure>
                    ))}
                  {renderAnswerInput(question)}
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="submit-bar">
        <div className="submit-bar-inner">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setSubmitConfirm(true)}
            disabled={submitting}
          >
            交卷
          </button>
        </div>
      </div>

      {submitConfirm && (
        <ConfirmDialog
          title="确认交卷"
          message="交卷后答案将锁定，不能修改。确认交卷？"
          confirmText="确认交卷"
          onConfirm={() => void doSubmit("manual")}
          onCancel={() => setSubmitConfirm(false)}
        />
      )}

      {exitConfirm && (
        <ConfirmDialog
          title="退出作答"
          message="草稿已自动保存，计时不会暂停。"
          confirmText="退出"
          onConfirm={backToDetail}
          onCancel={() => setExitConfirm(false)}
        />
      )}
    </>
  );
}
