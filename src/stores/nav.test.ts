import { beforeEach, describe, expect, it } from "vitest";
import { isImmersive, resetNavStore, useNavStore } from "./nav";

describe("导航状态（IA-002～IA-008）", () => {
  beforeEach(() => resetNavStore());

  it("初始位于试卷库", () => {
    expect(useNavStore.getState().route).toEqual({ name: "paperLibrary" });
  });

  it("导航后返回可回到上一页", () => {
    const { navigate, back } = useNavStore.getState();
    navigate({ name: "settings" });
    expect(useNavStore.getState().route).toEqual({ name: "settings" });

    back();
    expect(useNavStore.getState().route).toEqual({ name: "paperLibrary" });
  });

  it("无历史时返回保持当前页", () => {
    const { back } = useNavStore.getState();
    back();
    expect(useNavStore.getState().route).toEqual({ name: "paperLibrary" });
  });

  it("作答页与出卷页为沉浸式，隐藏左侧导航", () => {
    expect(isImmersive({ name: "exam", paperId: "p1" })).toBe(true);
    expect(isImmersive({ name: "generation" })).toBe(true);
    expect(isImmersive({ name: "paperLibrary" })).toBe(false);
    expect(isImmersive({ name: "grading", examId: "e1" })).toBe(false);
  });

  it("AI 对话抽屉可切换", () => {
    const { toggleDrawer, setDrawerOpen } = useNavStore.getState();
    expect(useNavStore.getState().drawerOpen).toBe(false);

    toggleDrawer();
    expect(useNavStore.getState().drawerOpen).toBe(true);

    setDrawerOpen(false);
    expect(useNavStore.getState().drawerOpen).toBe(false);
  });
});
