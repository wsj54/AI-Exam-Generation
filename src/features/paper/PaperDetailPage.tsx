import { useCallback, useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import Modal from "@/shared/components/Modal";
import Toast from "@/shared/components/Toast";
import { durationMinutes, formatDateTime } from "@/shared/utils/time";
import { call } from "@/services/ipc";
import { useNavStore } from "@/stores/nav";
import type { ExamSummary, OkResponse, PaperDetail } from "@/types/ipc";
import {
  EXAM_STATUS_LABELS,
  EXAM_STATUS_TAGS,
  QUESTION_TYPE_LABELS,
} from "./paperList";

interface Props {
  paperId: string;
}

function assetUrl(path: string): string {
  try {
    return convertFileSrc(path);
  } catch {
    // 非 Tauri 环境（如纯浏览器预览）下退回原路径
    return path;
  }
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

  function openRename() {
    if (!detail) {
      return;
    }
    setActionError(null);
    setRenameValue(detail.name);
    setRenaming(true);
  }

  function closeRename() {
    setRenaming(false);
    setActionError(null);
  }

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
      setNotice("已重命名");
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
      setNotice("试卷已删除");
      navigate({ name: "paperLibrary" });
    } catch (err) {
      setActionError(err);
      setBusy(false);
    }
  }

  const backLink = (
    <button type="button" className="back-link reveal" onClick={back}>
      <Icon name="arrow-left" />
      返回试卷库
    </button>
  );

  if (loading && !detail) {
    return (
      <>
        {backLink}
        <div className="card grade-progress reveal">
          <div className="spinner" />
          加载中…
        </div>
      </>
    );
  }

  if (loadError !== null || !detail) {
    return (
      <>
        {backLink}
        <div className="card card-pad reveal">
          <div className="empty">
            <Icon name="alert" />
            <b>未找到试卷</b>
            <span>{loadError !== null ? "加载失败，请重试" : "该试卷不存在或已被删除"}</span>
          </div>
          {loadError !== null && (
            <ErrorNotice error={loadError} onRetry={() => void load()} />
          )}
        </div>
      </>
    );
  }

  const questions = detail.content.questions;
  const missing = new Set(detail.missing_resources ?? []);
  const hasListening = questions.some((question) => question.media?.kind === "audio");
  const listenMax = detail.listen_max_plays ?? 2;

  const meta: Array<[string, string]> = [
    ["学习阶段", detail.stage],
    ["科目", detail.subject],
    ["总分", `${detail.total_score} 分`],
    ["限时", `${detail.duration_minutes} 分钟`],
    ["难度", detail.difficulty],
    ["听力次数", hasListening ? `${listenMax} 次` : "不适用"],
  ];

  return (
    <>
      {backLink}

      <div className="page-head reveal">
        <div>
          <h1 className="page-title">{detail.name}</h1>
          <div className="page-sub">
            {detail.stage} · {detail.subject}
          </div>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigate({ name: "exam", paperId })}
          >
            <Icon name="play" />
            {detail.has_draft ? "继续作答" : "开始作答"}
          </button>
          <button
            type="button"
            className="icon-btn"
            title="重命名"
            aria-label="重命名"
            onClick={openRename}
          >
            <Icon name="pencil" />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            title="删除"
            aria-label="删除"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            <Icon name="trash" />
          </button>
        </div>
      </div>

      {actionError !== null && !renaming && <ErrorNotice error={actionError} />}
      {notice !== null && <Toast message={notice} onDone={() => setNotice(null)} />}

      <div
        className="card card-pad reveal"
        style={{ animationDelay: "40ms", marginBottom: 16 }}
      >
        <div className="meta-grid">
          {meta.map(([label, value]) => (
            <div key={label} className="meta-item">
              <i>{label}</i>
              <b>{value}</b>
            </div>
          ))}
        </div>
      </div>

      <div
        className="card card-pad reveal"
        style={{ animationDelay: "80ms", marginBottom: 16 }}
      >
        <div className="section-title">
          <Icon name="list" /> 题目预览
          <span
            className="page-sub"
            style={{ display: "inline", marginLeft: 10, fontWeight: 400 }}
          >
            作答前不显示答案与评分标准
          </span>
        </div>
        {questions.length === 0 ? (
          <div className="empty">
            <Icon name="file-text" />
            <b>该试卷暂无题目内容</b>
          </div>
        ) : (
          questions.map((question, index) => {
            const media = question.media ?? null;
            const mediaMissing = media !== null && missing.has(media.path);
            return (
              <div key={question.id} className="q-preview">
                <div className="q-no">{index + 1}</div>
                <div className="qp-body">
                  <div className="qp-stem">{question.stem}</div>
                  {media && media.kind === "image" && !mediaMissing && (
                    <figure className="q-figure">
                      <img
                        src={assetUrl(media.path)}
                        alt={media.note || "题目图片"}
                        style={{ maxWidth: "100%", display: "block" }}
                      />
                      {media.note && <figcaption>{media.note}</figcaption>}
                    </figure>
                  )}
                  {question.options && question.options.length > 0 && (
                    <div className="qp-opts">
                      {question.options.map((option, optionIndex) => (
                        <div key={`${question.id}-${optionIndex}`}>
                          {String.fromCharCode(65 + optionIndex)}. {option}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="qp-foot">
                    <span className="tag t-mute">
                      {QUESTION_TYPE_LABELS[question.type] ?? question.type}
                    </span>
                    <span className="tag t-mute">{question.score} 分</span>
                    {media && media.kind === "audio" && (
                      <span className="tag t-mute">
                        <Icon name="volume" />
                        最大播放 {listenMax} 次
                      </span>
                    )}
                    {mediaMissing && (
                      <span className="tag t-danger">
                        <Icon name="alert" />
                        资源缺失
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="card reveal" style={{ animationDelay: "120ms" }}>
        <div className="card-pad">
          <div className="section-title">
            <Icon name="history" /> 答卷历史
          </div>
          {exams.length === 0 && (
            <div className="empty">
              <Icon name="file-text" />
              <b>尚未作答</b>
              <span>
                点击右上角「{detail.has_draft ? "继续作答" : "开始作答"}
                」，完成后答卷会归档在这里
              </span>
            </div>
          )}
        </div>
        {exams.map((exam) => {
          const duration = durationMinutes(exam.started_at, exam.submitted_at);
          return (
            <div
              key={exam.id}
              className="attempt-row"
              role="button"
              tabIndex={0}
              onClick={() => navigate({ name: "grading", examId: exam.id })}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  navigate({ name: "grading", examId: exam.id });
                }
              }}
            >
              <span
                className={exam.total_score === null ? "at-score null" : "at-score"}
              >
                {exam.total_score === null ? "—" : exam.total_score}
              </span>
              <span className={`tag ${EXAM_STATUS_TAGS[exam.status]}`}>
                {EXAM_STATUS_LABELS[exam.status]}
              </span>
              <span className="at-date">{formatDateTime(exam.started_at)}</span>
              <span className="at-dur">
                {duration === null ? "" : `${duration} 分钟`}
              </span>
              <Icon name="chevron-right" />
            </div>
          );
        })}
      </div>

      {renaming && (
        <Modal
          title="重命名试卷"
          onClose={closeRename}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeRename}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void commitRename()}
                disabled={busy}
              >
                保存
              </button>
            </>
          }
        >
          <div className="field">
            <label htmlFor="detailRenameInput">试卷名称</label>
            <input
              id="detailRenameInput"
              className="input"
              maxLength={60}
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void commitRename();
                }
              }}
            />
            <div className="hint">重命名不影响试卷内容与作答记录</div>
          </div>
          {actionError !== null && <ErrorNotice error={actionError} />}
        </Modal>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="删除试卷"
          message={`「${detail.name}」将一并删除该试卷的作答记录与对话记录，不可恢复。确认删除？`}
          confirmText="删除"
          danger
          onConfirm={() => void deletePaper()}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}
