import type { ReactNode } from "react";
import Icon from "./Icon";

interface Props {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  onClose: () => void;
}

/** 原型弹窗：modal-root / modal-backdrop / modal（含关闭按钮、标题、主体与底部操作）。 */
export default function Modal({ title, children, footer, wide, onClose }: Props) {
  return (
    <div className="modal-root">
      <div
        className="modal-backdrop"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        <div className={wide ? "modal modal-wide" : "modal"} role="dialog" aria-modal="true">
          <div className="modal-head">
            <b>{title}</b>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
              <Icon name="x" />
            </button>
          </div>
          <div className="modal-body">{children}</div>
          {footer != null && <div className="modal-foot">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
