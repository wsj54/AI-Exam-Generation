import { Fragment, useEffect, useState, type KeyboardEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import Modal from "@/shared/components/Modal";
import Toast from "@/shared/components/Toast";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { useNavStore } from "@/stores/nav";
import { usePaperStore } from "@/stores/paper";
import type { PaperSummary } from "@/types/ipc";
import { filterPapers, groupPapers } from "./paperList";

/** PG-001 试卷库（首页）：分组列表、搜索、新建出卷、重命名、删除（TASK-202）。 */
export default function PaperLibraryPage() {
  const navigate = useNavStore((state) => state.navigate);
  const papers = usePaperStore((state) => state.papers);
  const loaded = usePaperStore((state) => state.loaded);
  const loading = usePaperStore((state) => state.loading);
  const refresh = usePaperStore((state) => state.refresh);
  const rename = usePaperStore((state) => state.rename);
  const remove = usePaperStore((state) => state.remove);

  const online = useOnlineStatus();
  const [keyword, setKeyword] = useState("");
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<PaperSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PaperSummary | null>(null);

  useEffect(() => {
    let active = true;
    refresh().catch((err) => {
      if (active) {
        setLoadError(err);
      }
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  const filtered = filterPapers(papers, keyword);
  const groups = groupPapers(filtered);

  function openRename(paper: PaperSummary) {
    setActionError(null);
    setRenameTarget(paper);
    setRenameValue(paper.name);
  }

  function closeRename() {
    setRenameTarget(null);
    setActionError(null);
  }

  async function commitRename() {
    if (!renameTarget) {
      return;
    }
    const name = renameValue.trim();
    if (name.length === 0) {
      setActionError("试卷名称不能为空");
      return;
    }
    setBusyId(renameTarget.id);
    setActionError(null);
    try {
      await rename(renameTarget.id, name);
      setRenameTarget(null);
      setNotice("试卷已重命名");
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  function handleRenameKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      void commitRename();
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setBusyId(deleteTarget.id);
    setActionError(null);
    try {
      await remove(deleteTarget.id);
      setNotice(`已删除试卷「${deleteTarget.name}」`);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  const newPaperDisabled = !online;

  return (
    <>
      <div className="page-head reveal">
        <div>
          <h1 className="page-title">试卷库</h1>
          <div className="page-sub">
            按学习阶段与科目分组 · 共 {papers.length} 份
          </div>
        </div>
        <div className="search-bar">
          <Icon name="search" />
          <input
            className="input"
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索试卷…"
            autoComplete="off"
            aria-label="搜索试卷"
          />
        </div>
      </div>

      {!online && (
        <div className="exam-banner" role="note">
          <Icon name="alert" />
          <span>网络不可用：出卷功能暂不可用，浏览与管理试卷不受影响。</span>
        </div>
      )}
      {loadError !== null && (
        <ErrorNotice
          error={loadError}
          onRetry={() => {
            setLoadError(null);
            refresh().catch(setLoadError);
          }}
        />
      )}
      {actionError !== null && renameTarget === null && (
        <ErrorNotice error={actionError} />
      )}
      {notice !== null && <Toast message={notice} onDone={() => setNotice(null)} />}

      {!loaded && loading ? (
        <div className="card card-pad reveal">
          <div className="grade-progress">
            <div className="spinner" />
            加载中…
          </div>
        </div>
      ) : papers.length === 0 ? (
        <div className="card card-pad reveal">
          <div className="empty">
            <Icon name="library" />
            <b>还没有试卷</b>
            <span>从一段对话开始，生成你的第一份自测卷</span>
          </div>
          <div style={{ textAlign: "center", marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate({ name: "generation" })}
              disabled={newPaperDisabled}
              title={newPaperDisabled ? "网络不可用，出卷需联网" : undefined}
            >
              <Icon name="plus" />
              新建出卷
            </button>
          </div>
        </div>
      ) : groups.length === 0 ? (
        <div className="card card-pad reveal">
          <div className="empty">
            <Icon name="search" />
            <b>未找到匹配的试卷</b>
            <span>试试其他关键词，或清空搜索查看全部</span>
            <div style={{ marginTop: 16 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setKeyword("")}
              >
                清空搜索
              </button>
            </div>
          </div>
        </div>
      ) : (
        groups.map((group) => (
          <Fragment key={group.key}>
            <div className="group-h">
              {group.stage} · {group.papers.length} 份
            </div>
            <div className="paper-list">
              {group.papers.map((paper, index) => (
                <div
                  key={paper.id}
                  className="card paper-row reveal"
                  style={{ animationDelay: `${index * 40}ms` }}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    navigate({ name: "paperDetail", paperId: paper.id })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      navigate({ name: "paperDetail", paperId: paper.id });
                    }
                  }}
                >
                  <div className="pr-top">
                    <h3>{paper.name}</h3>
                    {paper.has_draft && <span className="tag t-primary">作答中</span>}
                  </div>
                  <div className="pr-meta">
                    <span>
                      <Icon name="file-text" />
                      {paper.subject}
                    </span>
                    <span>总分 {paper.total_score} 分</span>
                    <span>
                      <Icon name="clock" />
                      限时 {paper.duration_minutes} 分钟
                    </span>
                    <span>难度 {paper.difficulty}</span>
                  </div>
                  <div className="pr-foot">
                    <span className="tag t-mute">{paper.difficulty}</span>
                    <div
                      className="pr-ops"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="icon-btn"
                        title="重命名"
                        aria-label="重命名"
                        onClick={() => openRename(paper)}
                      >
                        <Icon name="pencil" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="删除"
                        aria-label="删除"
                        disabled={busyId !== null}
                        onClick={() => {
                          setActionError(null);
                          setDeleteTarget(paper);
                        }}
                      >
                        <Icon name="trash" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Fragment>
        ))
      )}

      {renameTarget && (
        <Modal
          title="重命名试卷"
          onClose={closeRename}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeRename}
                disabled={busyId === renameTarget.id}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void commitRename()}
                disabled={busyId === renameTarget.id}
              >
                保存
              </button>
            </>
          }
        >
          <div className="field">
            <label htmlFor="renameInput">试卷名称</label>
            <input
              id="renameInput"
              className="input"
              maxLength={60}
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={handleRenameKey}
            />
            <div className="hint">重命名不影响试卷内容与作答记录</div>
          </div>
          {actionError !== null && <ErrorNotice error={actionError} />}
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="删除试卷"
          message={`「${deleteTarget.name}」将一并删除该试卷的作答记录与对话记录，不可恢复。确认删除？`}
          confirmText="删除"
          danger
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}
