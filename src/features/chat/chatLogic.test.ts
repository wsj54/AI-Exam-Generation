import { describe, expect, it } from "vitest";
import {
  ATTACH_LABEL,
  canSendChat,
  chatEmptyText,
  chatPhaseHint,
} from "./chatLogic";

describe("对话抽屉逻辑（AI-602）", () => {
  it("空输入、等待回复、断网时不可发送", () => {
    expect(canSendChat("  ", false, true)).toBe(false);
    expect(canSendChat("什么是定义域", true, true)).toBe(false);
    expect(canSendChat("什么是定义域", false, false)).toBe(false);
  });

  it("联网且非等待且有内容时可发送", () => {
    expect(canSendChat("什么是定义域", false, true)).toBe(true);
  });

  it("作答期与判分后显示不同的护栏说明", () => {
    expect(chatPhaseHint("restricted")).toContain("护栏生效");
    expect(chatPhaseHint("free")).toContain("判分已结束");
  });

  it("空态文案区分阶段", () => {
    expect(chatEmptyText("restricted")).toContain("题意");
    expect(chatEmptyText("free")).toContain("思路");
  });

  it("附带界面内容选项文案固定", () => {
    expect(ATTACH_LABEL).toBe("附带当前界面内容");
  });
});
