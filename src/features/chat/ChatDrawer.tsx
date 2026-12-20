import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { formatDateTime } from "@/shared/utils/time";
import {
  IPC_EVENTS,
  call,
  IpcError,
  onEvent,
  type ChatReplyPayload,
} from "@/services/ipc";
import { useChatStore } from "@/stores/chat";
import { useNavStore } from "@/stores/nav";
import type { ChatContextView, ChatSendResult, OkResponse } from "@/types/ipc";
import {
  ATTACH_LABEL,
  canSendChat,
  chatEmptyText,
  chatPhaseHint,
} from "./chatLogic";

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * PG-007 AI 对话抽屉（全局覆盖层，AI-602）：
 * 消息列表与发送、附带界面内容勾选（默认不勾）、作答期护栏提示、判分后讨论、按试卷归集、清空二次确认。
 */
export default function ChatDrawer({ open, onClose }: Props) {
  const online = useOnlineStatus();
  const navigate = useNavStore((state) => state.navigate);
  const activePaperId = useChatStore((state) => state.activePaperId);

  const [context, setContext] = useState<ChatContextView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [input, setInput] = useState("");
  const [attach, setAttach] = useState(false);
  const [sending, setSending] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const pendingTaskRef = useRef<string | null>(null);
  const baselineRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!activePaperId) {
      setContext(null);
      return;
    }
    setLoading(true);
    try {
      const view = await call<ChatContextView>("chat_get", {
        paper_id: activePaperId,
      });
      setContext(view);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [activePaperId]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  // 订阅 chat.reply 事件（非流式整段返回）
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;

    onEvent<ChatReplyPayload>(IPC_EVENTS.chatReply, (payload) => {
      if (!alive) {
        return;
      }
      if (pendingTaskRef.current && payload.task_id !== pendingTaskRef.current) {
        return;
      }
      pendingTaskRef.current = null;
      baselineRef.current = null;
      setWaiting(false);
      if (payload.error) {
        setActionError(payload.error);
      }
      void load();
    }).then((fn) => {
      if (alive) {
        unlisten = fn;
      } else {
        fn();
      }
    });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [load]);

  // 等待回复期间的轮询兜底（防止事件在抽屉关闭期间遗漏）
  useEffect(() => {
    if (!open || !waiting || !activePaperId) {
      return;
    }
    const timer = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(timer);
  }, [open, waiting, activePaperId, load]);

  // 通过消息数量变化判定回复已落库
  useEffect(() => {
    if (
      waiting &&
      context &&
      baselineRef.current !== null &&
      context.messages.length > baselineRef.current
    ) {
      setWaiting(false);
      pendingTaskRef.current = null;
      baselineRef.current = null;
    }
  }, [waiting, context]);

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePaperId || !canSendChat(input, waiting || sending, online)) {
      return;
    }
    setActionError(null);
    setSending(true);
    const baseline = context?.messages.length ?? 0;
    try {
      const result = await call<ChatSendResult>("chat_send", {
        paper_id: activePaperId,
        content: input.trim(),
        attach_context: attach,
      });
      pendingTaskRef.current = result.task_id;
      baselineRef.current = baseline;
      setInput("");
      setAttach(false);
      setWaiting(true);
      await load();
    } catch (err) {
      setActionError(err);
      baselineRef.current = null;
      pendingTaskRef.current = null;
    } finally {
      setSending(false);
    }
  }

  async function handleClear() {
    if (!activePaperId) {
      return;
    }
    setActionError(null);
    try {
      await call<OkResponse>("chat_clear", { paper_id: activePaperId });
      setConfirmClear(false);
      await load();
    } catch (err) {
      setActionError(err);
      setConfirmClear(false);
    }
  }

  if (!open) {
    return null;
  }

  const phase = context?.phase ?? "restricted";
  const messages = context?.messages ?? [];
  const notBound =
    actionError instanceof IpcError && actionError.code === "NO_MODEL_BOUND";
  const sendDisabled = sending || !canSendChat(input, waiting, online);

  return (
    <aside className="drawer" role="dialog" aria-label="AI 对话">
      <header className="drawer__header">
        <h3>AI 对话</h3>
        <div className="drawer__header-actions">
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            disabled={!activePaperId || messages.length === 0}
          >
            清空
          </button>
          <button type="button" onClick={onClose} aria-label="关闭对话">
            关闭
          </button>
        </div>
      </header>

      <div className="drawer__body">
        {!online && (
          <p className="banner banner--warn">
            网络不可用：AI 暂不可用，作答与浏览不受影响。
          </p>
        )}

        {!activePaperId ? (
          <div className="chat-empty">
            <p>对话按试卷归集。请先打开一份试卷（试卷详情、作答页或答卷详情），再从这里发起对话。</p>
            <button type="button" onClick={() => navigate({ name: "paperLibrary" })}>
              前往试卷库
            </button>
          </div>
        ) : (
          <>
            <p
              className={
                phase === "restricted"
                  ? "guardrail-hint"
                  : "chat-free-hint"
              }
              role="note"
            >
              {chatPhaseHint(phase)}
            </p>

            {error !== null && (
              <ErrorNotice error={error} onRetry={() => void load()} />
            )}

            {loading && messages.length === 0 ? (
              <p className="page__hint">加载对话记录…</p>
            ) : messages.length === 0 ? (
              <p className="page__hint">{chatEmptyText(phase)}</p>
            ) : (
              <ul className="chat-messages">
                {messages.map((message) => (
                  <li
                    key={message.id}
                    className={
                      message.role === "user"
                        ? "chat-message chat-message--user"
                        : "chat-message chat-message--assistant"
                    }
                  >
                    <div className="chat-message__meta">
                      <span>{message.role === "user" ? "我" : "AI"}</span>
                      <span>{formatDateTime(message.created_at)}</span>
                      {message.context_attached && (
                        <span className="badge">已附带界面内容</span>
                      )}
                    </div>
                    <div className="chat-message__content">{message.content}</div>
                  </li>
                ))}
              </ul>
            )}

            {waiting && (
              <p className="chat-waiting" role="status">
                AI 正在思考…（等待期间可继续查看页面）
              </p>
            )}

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

            <form className="chat-composer" onSubmit={handleSend}>
              <textarea
                className="exam-textarea chat-composer__input"
                rows={3}
                value={input}
                placeholder={
                  phase === "restricted"
                    ? "可以问题意、概念与术语…"
                    : "输入你想讨论的问题…"
                }
                disabled={!online || sending}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <label
                className="checkbox chat-composer__attach"
                title="勾选后本次对话会附带当前界面内容进入模型上下文，但不会显示在对话界面与记录中"
              >
                <input
                  type="checkbox"
                  checked={attach}
                  disabled={!online || sending}
                  onChange={(e) => setAttach(e.target.checked)}
                />
                {ATTACH_LABEL}
              </label>
              <div className="chat-composer__actions">
                <button
                  type="submit"
                  className="button--primary"
                  disabled={sendDisabled}
                  title={
                    !online
                      ? "网络不可用，AI 暂不可用"
                      : waiting
                        ? "等待上一条回复"
                        : undefined
                  }
                >
                  {sending || waiting ? "等待回复…" : "发送"}
                </button>
              </div>
            </form>
          </>
        )}
      </div>

      {confirmClear && (
        <ConfirmDialog
          title="清空对话"
          message="确认清空该试卷的全部对话记录？清空后不可恢复。"
          confirmText="确认清空"
          danger
          onConfirm={() => void handleClear()}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </aside>
  );
}
