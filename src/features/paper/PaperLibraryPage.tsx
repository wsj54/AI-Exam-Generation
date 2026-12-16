import { useEffect, useState, type KeyboardEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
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

  const [renameId, setRenameId] = useState<string | null>(null);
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

  function startRename(paper: PaperSummary) {
    setActionError(null);
    setRenameId(paper.id);
    setRenameValue(paper.name);
  }

  async function commitRename() {
    if (!renameId) {
      return;
    }
    const name = renameValue.trim();
    if (name.length === 0) {
      setActionError("试卷名称不能为空");
      return;
    }
    setBusyId(renameId);
    setActionError(null);
    try {
      await rename(renameId, name);
      setRenameId(null);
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
    } else if (event.key === "Escape") {
      setRenameId(null);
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
    <section className="page">
      <header className="page__header">
        <h2>试卷库</h2>
        <button
          type="button"
          onClick={() => navigate({ name: "generation" })}
          disabled={newPaperDisabled}
          title={newPaperDisabled ? "网络不可用，出卷需联网" : undefined}
        >
          新建出卷
        </button>
      </header>

      {!online && (
        <p className="banner banner--warn">
          网络不可用：出卷功能暂不可用，浏览与管理试卷不受影响。
        </p>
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
      {actionError !== null && <ErrorNotice error={actionError} />}
      {notice !== null && (
        <p className="settings-notice" role="status">
          {notice}
        </p>
      )}

      {!loaded && loading ? (
        <p className="page__hint">加载中…</p>
      ) : papers.length === 0 ? (
        <div className="empty-state">
          <p>还没有试卷。点击「新建出卷」，通过对话生成第一份试卷。</p>
          <button
            type="button"
            onClick={() => navigate({ name: "generation" })}
            disabled={newPaperDisabled}
          >
            新建出卷
          </button>
        </div>
      ) : (
        <>
          <div className="search-bar">
            <input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索试卷名称、学习阶段或科目"
              aria-label="搜索试卷"
            />
            {keyword.trim().length > 0 && (
              <button type="button" onClick={() => setKeyword("")}>
                清空搜索
              </button>
            )}
          </div>

          {groups.length === 0 ? (
            <div className="empty-state">
              <p>没有找到匹配「{keyword.trim()}」的试卷。</p>
              <button type="button" onClick={() => setKeyword("")}>
                清空搜索
              </button>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className="paper-group">
                <h3 className="paper-group__title">
                  {group.stage} · {group.subject}
                </h3>
                <ul className="paper-list">
                  {group.papers.map((paper) => (
                    <li key={paper.id} className="paper-card">
                      <div
                        className="paper-card__body"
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
                        <div className="paper-card__title">
                          <strong>{paper.name}</strong>
                          {paper.has_draft && (
                            <span className="badge badge--active">作答中</span>
                          )}
                        </div>
                        <div className="paper-card__meta">
                          <span>{paper.difficulty}</span>
                          <span>{paper.total_score} 分</span>
                          <span>{paper.duration_minutes} 分钟</span>
                        </div>
                      </div>

                      {renameId === paper.id ? (
                        <div className="paper-card__actions">
                          <input
                            type="text"
                            value={renameValue}
                            autoFocus
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={handleRenameKey}
                            aria-label="新试卷名称"
                          />
                          <button
                            type="button"
                            onClick={() => void commitRename()}
                            disabled={busyId === paper.id}
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenameId(null)}
                            disabled={busyId === paper.id}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="paper-card__actions">
                          <button type="button" onClick={() => startRename(paper)}>
                            重命名
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(paper)}
                            disabled={busyId !== null}
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="删除试卷"
          message={`确认删除「${deleteTarget.name}」？删除后将一并删除该试卷的作答记录与对话记录，且不可恢复。`}
          confirmText="确认删除"
          danger
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </section>
  );
}
