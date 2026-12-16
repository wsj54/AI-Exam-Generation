interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * PG-007 AI 对话抽屉（全局覆盖层）。
 * 上下文勾选、护栏话术与对话记录由 AI-602 实现；此处仅提供挂载点与开合。
 */
export default function ChatDrawer({ open, onClose }: Props) {
  if (!open) {
    return null;
  }

  return (
    <aside className="drawer" role="dialog" aria-label="AI 对话">
      <header className="drawer__header">
        <h3>AI 对话</h3>
        <button type="button" onClick={onClose} aria-label="关闭对话">
          关闭
        </button>
      </header>
      <div className="drawer__body">
        <p className="page__hint">
          对话记录按试卷归集、可勾选附带界面内容，作答期受护栏约束（AI-602）。
        </p>
      </div>
    </aside>
  );
}
