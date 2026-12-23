import { useEffect, useRef } from "react";
import Icon from "./Icon";

interface Props {
  message: string;
  type?: "success" | "danger" | "warn";
  /** 展示结束后回调（由调用方清空提示） */
  onDone: () => void;
}

/** 原型吐司：居中浮层，2.6 秒后自动消失。 */
export default function Toast({ message, type = "success", onDone }: Props) {
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const timer = window.setTimeout(() => doneRef.current(), 2600);
    return () => window.clearTimeout(timer);
  }, [message]);

  return (
    <div className="toast-wrap">
      <div className={`toast toast-${type} show`} role="status">
        <Icon name={type === "success" ? "check" : "alert"} />
        <span>{message}</span>
      </div>
    </div>
  );
}
