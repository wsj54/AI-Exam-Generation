import { useCallback, useEffect, useState } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { durationMinutes, formatDateTime } from "@/shared/utils/time";
import { call } from "@/services/ipc";
import { useNavStore } from "@/stores/nav";
import type { ExamSummary, OkResponse, PaperDetail } from "@/types/ipc";
import { EXAM_STATUS_LABELS, QUESTION_TYPE_LABELS } from "./paperList";

interface Props {
  paperId: string;
}

/** PG-002 试卷详情：元信息、预览（不含答案）、开始/继续作答、答卷历史、管理（TASK-202）。 */
export default function PaperDetailPage({ paperId }: Props) {
  const navigate = useNavStore((state) => state.navigate);
  const back = useNavStore((state) => state.back);

  const [detail, setDetail] = useState<PaperDetail | null>(null);
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [paper, examList] = await Promise.all([
        call<PaperDetail>("paper_get", { paper_id: paperId }),
        call<ExamSummary[]>("exam_list_by_paper", { paper_id: paperId }),
      ]);
      setDetail(paper);
      setExams(examList);
      setRenameValue(paper.name);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [paperId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function commitRename() {
    const name = renameValue.trim();
    if (name.length === 0) {
      setActionError("试卷名称不能为空");
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await call<OkResponse>("paper_rename", { paper_id: paperId, name });
      setRenaming(false);
      setNotice("试卷已重命名");
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function deletePaper() {
    setBusy(true);
    setActionError(null);
    try {
      await call<OkResponse>("paper_delete", { paper_id: paperId });
      navigate({ name: "paperLibrary" });
    } catch (err) {
      setActionError(err);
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
          <h2>试卷详情</h2>
          <button type="button" onClick={back}>
            返回试卷库
          </button>
        </header>
        {loadError !== null && (
          <ErrorNotice error={loadError} onRetry={() => void load()} />
        )}
      </section>
    );
  }

  const missing = new Set(detail.missing_resources ?? []);

  return (
    <section className="page">
      <header className="page__header">
        <div className="page__title-row">
          <button type="button" onClick={back}>
            返回
          </button>
          <h2>{detail.name}</h2>
          {detail.has_draft && <span className="badge badge--active">作答中</span>}
        </div>
        <div className="page__actions">
          {renaming ? (
            <>
              <input
                type="text"
                value={renameValue}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                aria-label="新试卷名称"
              />
              <button type="button" onClick={() => void commitRename()} disabled={busy}>
                保存
              </button>
              <button type="button" onClick={() => setRenaming(false)} disabled={busy}>
                取消
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setRenaming(true);
                  setRenameValue(detail.name);
                }}
              >
                重命名
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={busy}
              >
                删除
              </button>
            </>
          )}
        </div>
      </header>

      {actionError !== null && <ErrorNotice error={actionError} />}
      {notice !== null && (
        <p className="settings-notice" role="status">
          {notice}
        </p>
      )}

      <section className="meta-grid" aria-label="试卷元信息">
        <span>学习阶段：{detail.stage}</span>
        <span>科目：{detail.subject}</span>
        <span>难度：{detail.difficulty}</span>
        <span>总分：{detail.total_score}</span>
        <span>限时：{detail.duration_minutes} 分钟</span>
        <span>
          听力最大播放次数：
          {detail.listen_max_plays === null
            ? "默认（2 次）"
            : `${detail.listen_max_plays} 次`}
        </span>
        <span>创建时间：{formatDateTime(detail.created_at)}</span>
      </section>

      <div className="page__actions">
        <button
          type="button"
          className="button--primary"
          onClick={() => navigate({ name: "exam", paperId })}
        >
          {detail.has_draft ? "继续作答" : "开始作答"}
        </button>
        <span className="page__hint">
          {detail.has_draft
            ? "存在未完成的作答，进入后可继续上次进度。"
            : "开始后将立即计时，计时期间不可暂停。"}
        </span>
      </div>

      <section className="detail-section">
        <h3>题目预览</h3>
        {detail.content.questions.length === 0 ? (
          <p className="page__hint">该试卷暂无题目内容。</p>
        ) : (
          <ol className="question-preview">
            {detail.content.questions.map((question, index) => {
              const mediaMissing =
                question.media != null && missing.has(question.media.path);
              return (
                <li key={question.id} className="question-preview__item">
                  <div className="question-preview__head">
                    <strong>第 {index + 1} 题</strong>
                    <span className="badge">
                      {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                    </span>
                    <span className="page__meta">{question.score} 分</span>
                  </div>
                  <p className="question-preview__stem">{question.stem}</p>
                  {question.options && question.options.length > 0 && (
                    <ul className="question-preview__options">
                      {question.options.map((option) => (
                        <li key={option}>{option}</li>
                      ))}
                    </ul>
                  )}
                  {question.media && (
                    <p className="page__meta">
                      {question.media.kind === "image" ? "含图片" : "含听力音频"}
                      {question.media.note ? `（${question.media.note}）` : ""}
                      {mediaMissing && (
                        <span className="badge badge--danger">资源缺失</span>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="detail-section">
        <h3>答卷历史</h3>
        {exams.length === 0 ? (
          <p className="page__hint">尚未作答。</p>
        ) : (
          <ul className="exam-list">
            {exams.map((exam) => {
              const duration = durationMinutes(exam.started_at, exam.submitted_at);
              return (
                <li key={exam.id}>
                  <button
                    type="button"
                    className="exam-row"
                    onClick={() =>
                      navigate({ name: "grading", examId: exam.id })
                    }
                  >
                    <span className={`badge badge--${exam.status}`}>
                      {EXAM_STATUS_LABELS[exam.status]}
                    </span>
                    <span>{formatDateTime(exam.started_at)}</span>
                    <span>{duration === null ? "—" : `${duration} 分钟`}</span>
                    <span>
                      {exam.total_score === null ? "—" : `${exam.total_score} 分`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {confirmDelete && (
        <ConfirmDialog
          title="删除试卷"
          message={`确认删除「${detail.name}」？删除后将一并删除该试卷的作答记录与对话记录，且不可恢复。`}
          confirmText="确认删除"
          danger
          onConfirm={() => void deletePaper()}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </section>
  );
}
