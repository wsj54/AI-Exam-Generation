import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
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
import { canSendChat, chatEmptyText } from "./chatLogic";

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
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="ai-drawer open" role="dialog" aria-modal="true" aria-label="AI 对话">
        <header className="drawer-head">
          <Icon name="sparkles" />
          <b>AI 助手</b>
          <span className="drawer-sub">
            {activePaperId ? "当前试卷" : "未关联试卷"}
          </span>
          {activePaperId && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setConfirmClear(true)}
              disabled={messages.length === 0}
              aria-label="清空对话"
              title="清空对话"
            >
              <Icon name="trash" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="关闭"
          >
            <Icon name="x" />
          </button>
        </header>

        {activePaperId && phase === "restricted" && (
          <div className="guard-banner" role="note">
            <Icon name="shield" />
            作答期求助模式：只解释题意与概念，不提供答案与解题思路
          </div>
        )}

        <div className="drawer-msgs">
          {!online && (
            <div className="missing-tip" role="note">
              <Icon name="alert" />
              <span>网络不可用：AI 暂不可用，作答与浏览不受影响。</span>
            </div>
          )}

          {error !== null && (
            <ErrorNotice error={error} onRetry={() => void load()} />
          )}

          {!activePaperId ? (
            <div className="chat-empty">
              暂无对话记录。打开一份试卷后，对话将按试卷归集保存。
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => navigate({ name: "paperLibrary" })}
                >
                  前往试卷库
                </button>
              </div>
            </div>
          ) : loading && messages.length === 0 ? (
            <div className="chat-empty">加载对话记录…</div>
          ) : messages.length === 0 ? (
            <div className="chat-empty">{chatEmptyText(phase)}</div>
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={message.role === "user" ? "msg msg-user" : "msg msg-ai"}
              >
                <div className="msg-ava">
                  <Icon name={message.role === "user" ? "file-text" : "sparkles"} />
                </div>
                <div className="msg-body">
                  {message.content}
                  {message.context_attached && (
                    <div className="chat-msg-ctx">已附带界面内容</div>
                  )}
                </div>
              </div>
            ))
          )}

          {waiting && (
            <div className="msg msg-ai">
              <div className="msg-ava">
                <Icon name="sparkles" />
              </div>
              <div className="msg-body typing" role="status">
                <i />
                <i />
                <i />
              </div>
            </div>
          )}

          {actionError !== null && (
            <div>
              <ErrorNotice error={actionError} />
              {notBound && (
                <div style={{ marginTop: 8 }}>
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
        </div>

        <label
          className={activePaperId ? "ctx-row" : "ctx-row disabled"}
          title={
            activePaperId
              ? "勾选后本次对话会附带当前界面内容进入模型上下文，但不会显示在对话界面与记录中"
              : "当前页面没有打开的试卷，无可附带内容"
          }
        >
          <input
            type="checkbox"
            checked={attach}
            disabled={!activePaperId || !online || sending}
            onChange={(e) => setAttach(e.target.checked)}
          />
          <span>附带当前试卷内容进入上下文</span>
        </label>

        <form className="drawer-input" onSubmit={handleSend}>
          <input
            type="text"
            value={input}
            placeholder={
              !activePaperId
                ? "请先打开一份试卷…"
                : phase === "restricted"
                  ? "可以问题意、概念与术语…"
                  : "输入消息…"
            }
            autoComplete="off"
            disabled={!activePaperId || !online || sending}
            onChange={(e) => setInput(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-icon"
            aria-label="发送"
            disabled={sendDisabled || !activePaperId}
            title={
              !online
                ? "网络不可用，AI 暂不可用"
                : waiting
                  ? "等待上一条回复"
                  : undefined
            }
          >
            <Icon name="send" />
          </button>
        </form>
      </aside>

      {confirmClear && (
        <ConfirmDialog
          title="清空对话"
          message="将清空当前试卷的全部对话记录，不可恢复。确认清空？"
          confirmText="清空"
          danger
          onConfirm={() => void handleClear()}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </>
  );
}
