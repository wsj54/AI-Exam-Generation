import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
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

  if (loading && !paper) {
    return (
      <section className="page">
        <p className="page__hint">加载中…</p>
      </section>
    );
  }

  if (startError !== null) {
    return (
      <section className="page">
        <header className="page__header">
          <h2>作答</h2>
        </header>
        <ErrorNotice error={startError} onRetry={() => void startExam()} />
        <div className="page__actions">
          <button type="button" onClick={() => navigate({ name: "paperDetail", paperId })}>
            返回试卷详情
          </button>
        </div>
      </section>
    );
  }

  if (draftExists) {
    return (
      <section className="page">
        <div className="overlay">
          <div className="dialog" role="dialog" aria-modal="true" aria-label="继续作答">
            <h3 className="dialog__title">存在未完成的作答</h3>
            <p className="dialog__message">
              该试卷有一份未完成的草稿。要继续上次作答，还是放弃草稿重新开始？
            </p>
            <div className="dialog__actions">
              <button
                type="button"
                className="button--primary"
                onClick={() => void startExam("continue")}
              >
                继续上次作答
              </button>
              <button type="button" onClick={() => setRestartConfirm(true)}>
                放弃草稿、重新开始
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: "paperDetail", paperId })}
              >
                返回试卷详情
              </button>
            </div>
          </div>
        </div>
        {restartConfirm && (
          <ConfirmDialog
            title="重新开始作答"
            message="将放弃已保存的草稿并重新计时，原草稿不可恢复。确认继续？"
            confirmText="确认放弃并重新开始"
            danger
            onConfirm={() => {
              setRestartConfirm(false);
              void startExam("restart");
            }}
            onCancel={() => setRestartConfirm(false)}
          />
        )}
      </section>
    );
  }

  if (!paper || !session) {
    return (
      <section className="page">
        <p className="page__hint">加载中…</p>
      </section>
    );
  }

  // 已交卷（含超时恢复自动交卷）/ 判分中 / 待判分 / 已判分
  if (session.status !== "answering") {
    return (
      <section className="page">
        <header className="page__header">
          <h2>作答已结束</h2>
          <span className={`badge badge--${session.status}`}>
            {EXAM_STATUS_LABELS[session.status]}
          </span>
        </header>
        <p>答案已锁定，不能修改。</p>

        {session.status === "submitted" ? (
          <div className="exam-result-panel">
            <p>请选择算分方式：</p>
            {!online && (
              <p className="banner banner--warn">
                网络不可用：交卷已保存，交卷后仅能转待判分；网络恢复后可补算。
              </p>
            )}
            {actionError !== null && (
              <div className="generation-error">
                <ErrorNotice error={actionError} />
                {actionError instanceof IpcError &&
                  actionError.code === "NO_MODEL_BOUND" && (
                    <button
                      type="button"
                      onClick={() => navigate({ name: "settings" })}
                    >
                      去设置
                    </button>
                  )}
              </div>
            )}
            <div className="page__actions">
              <button
                type="button"
                className="button--primary"
                disabled={!online || gradingBusy}
                title={!online ? "网络不可用，暂不能立即算分" : undefined}
                onClick={() => void chooseGrading(true)}
              >
                {gradingBusy ? "处理中…" : "立即算分"}
              </button>
              <button
                type="button"
                disabled={gradingBusy}
                onClick={() => void chooseGrading(false)}
              >
                稍后补算
              </button>
            </div>
          </div>
        ) : (
          <div className="page__actions">
            <button
              type="button"
              className="button--primary"
              onClick={() => navigate({ name: "grading", examId: session.exam_id })}
            >
              查看答卷
            </button>
            <button
              type="button"
              onClick={() => navigate({ name: "paperDetail", paperId })}
            >
              返回试卷详情
            </button>
          </div>
        )}
      </section>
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
          <div className="exam-options" role="radiogroup">
            {(question.options ?? []).map((option, index) => {
              const value = optionValue(option, index);
              return (
                <label key={`${question.id}-${index}`} className="exam-option">
                  <input
                    type="radio"
                    name={`question-${question.id}`}
                    checked={answers[question.id] === value}
                    onChange={() => updateAnswer(question.id, value)}
                  />
                  {option}
                </label>
              );
            })}
          </div>
        );
      case "fill_in_blank": {
        const blanks = Math.max(1, countBlanks(question.stem));
        const values = fillValues(answers, question.id, blanks);
        return (
          <div className="exam-blanks">
            {values.map((value, index) => (
              <label key={`${question.id}-blank-${index}`} className="exam-blank">
                <span>第 {index + 1} 空</span>
                <input
                  type="text"
                  value={value}
                  onChange={(e) => updateFill(question, index, e.target.value)}
                />
              </label>
            ))}
          </div>
        );
      }
      case "short_answer":
      case "essay": {
        const value = typeof answers[question.id] === "string"
          ? (answers[question.id] as string)
          : "";
        return (
          <textarea
            className="exam-textarea"
            rows={4}
            value={value}
            placeholder="请输入作答内容"
            onChange={(e) => updateAnswer(question.id, e.target.value)}
          />
        );
      }
    }
  }

  return (
    <section className="page exam-page">
      <div className="exam-topbar">
        <span
          className={
            isCountdownWarning(remaining)
              ? "exam-countdown exam-countdown--warn"
              : "exam-countdown"
          }
        >
          剩余时间 {formatRemaining(remaining)}
        </span>
        <span className="page__meta">
          已答 {answeredCount(questions, answers)} / {questions.length}
        </span>
        {draftText && (
          <span
            className={
              draftStatus === "error"
                ? "draft-status draft-status--error"
                : "draft-status"
            }
            role="status"
          >
            {draftText}
          </span>
        )}
        <span className="exam-topbar__spacer" />
        <button
          type="button"
          onClick={toggleDrawer}
          disabled={!online}
          title={!online ? "网络不可用，AI 暂不可用" : undefined}
        >
          AI 对话
        </button>
        <button type="button" onClick={() => setExitConfirm(true)}>
          退出
        </button>
      </div>

      <p className="guardrail-hint" role="note">
        {GUARDRAIL_HINT}
      </p>

      {!online && (
        <p className="banner banner--warn">
          网络不可用：AI 对话暂不可用；作答、听力与草稿保存不受影响，交卷后仅能转待判分。
        </p>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}

      <ol className="exam-questions">
        {questions.map((question, index) => {
          const media = question.media ?? null;
          const mediaMissing = media !== null && missing.has(media.path);
          const used = media ? (listenUsage[media.path] ?? 0) : 0;
          return (
            <li key={question.id} className="exam-question">
              <div className="exam-question__head">
                <strong>第 {index + 1} 题</strong>
                <span className="badge">
                  {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                </span>
                <span className="page__meta">{question.score} 分</span>
              </div>
              <p className="exam-question__stem">{question.stem}</p>

              {media && media.kind === "image" && (
                mediaMissing ? (
                  <p className="banner banner--warn">
                    资源文件缺失，无法显示图片：{media.path}
                  </p>
                ) : (
                  <img
                    className="exam-question__image"
                    src={assetUrl(media.path)}
                    alt="题目图片"
                    style={{ maxWidth: imageMaxWidth }}
                  />
                )
              )}

              {media && media.kind === "audio" && (
                mediaMissing ? (
                  <p className="banner banner--warn">
                    资源文件缺失，无法播放音频：{media.path}
                  </p>
                ) : (
                  <div className="exam-audio">
                    <audio
                      ref={(el) => {
                        audioRefs.current[media.path] = el;
                      }}
                      src={assetUrl(media.path)}
                      preload="none"
                    />
                    <button
                      type="button"
                      onClick={() => void handlePlayListen(question)}
                      disabled={used >= maxPlays}
                    >
                      播放听力
                    </button>
                    <span className="page__meta">
                      剩余 {listenRemaining(maxPlays, used)} 次 / 共 {maxPlays} 次
                    </span>
                    {used >= maxPlays && (
                      <span className="badge badge--danger">已达上限</span>
                    )}
                  </div>
                )
              )}

              {renderAnswerInput(question)}
            </li>
          );
        })}
      </ol>

      <div className="exam-footer">
        <button
          type="button"
          className="button--primary"
          onClick={() => setSubmitConfirm(true)}
          disabled={submitting}
        >
          交卷
        </button>
        <span className="page__hint">交卷后答案将锁定，不能修改。</span>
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
          message="草稿将保留，计时继续。确认退出？"
          confirmText="退出"
          onConfirm={() => navigate({ name: "paperDetail", paperId })}
          onCancel={() => setExitConfirm(false)}
        />
      )}
    </section>
  );
}
