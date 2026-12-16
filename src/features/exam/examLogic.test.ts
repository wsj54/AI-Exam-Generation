import { describe, expect, it } from "vitest";
import type { QuestionPreview } from "@/types/ipc";
import {
  answeredCount,
  countBlanks,
  fillValues,
  isAnswered,
  isCountdownWarning,
  listenRemaining,
  optionValue,
} from "./examLogic";

const single: QuestionPreview = {
  id: "q1",
  type: "single_choice",
  score: 3,
  stem: "单选题",
  options: ["A. 甲", "B. 乙"],
};

const blank: QuestionPreview = {
  id: "q2",
  type: "fill_in_blank",
  score: 4,
  stem: "光速约为 ____ m/s，声速约为 ____ m/s。",
};

const essay: QuestionPreview = {
  id: "q3",
  type: "essay",
  score: 6,
  stem: "论述题",
};

describe("作答页纯逻辑（TASK-402）", () => {
  it("统计填空空位（含全角与单个下划线不计）", () => {
    expect(countBlanks("____ 与 ____")).toBe(2);
    expect(countBlanks("全角＿＿")).toBe(1);
    expect(countBlanks("单个 _ 不算")).toBe(0);
  });

  it("单选选项取值取前缀字母，否则保留原文", () => {
    expect(optionValue("A. 甲", 0)).toBe("A");
    expect(optionValue("B、乙", 1)).toBe("B");
    expect(optionValue("甲", 0)).toBe("甲");
    expect(optionValue("", 2)).toBe("C");
  });

  it("按题型判断是否已作答", () => {
    expect(isAnswered(single, {})).toBe(false);
    expect(isAnswered(single, { q1: "A" })).toBe(true);
    expect(isAnswered(blank, { q2: ["", ""] })).toBe(false);
    expect(isAnswered(blank, { q2: ["", "340"] })).toBe(true);
    expect(isAnswered(essay, { q3: "  " })).toBe(false);
    expect(isAnswered(essay, { q3: "答" })).toBe(true);
  });

  it("统计已答进度", () => {
    expect(answeredCount([single, blank, essay], {})).toBe(0);
    expect(answeredCount([single, blank, essay], { q1: "A", q3: "内容" })).toBe(2);
  });

  it("填空值不足时补空", () => {
    expect(fillValues({ q2: ["3e8"] }, "q2", 2)).toEqual(["3e8", ""]);
    expect(fillValues({}, "q2", 2)).toEqual(["", ""]);
  });

  it("听力剩余次数不为负", () => {
    expect(listenRemaining(2, 0)).toBe(2);
    expect(listenRemaining(2, 2)).toBe(0);
    expect(listenRemaining(2, 5)).toBe(0);
  });

  it("剩余时间进入最后 60 秒转警示", () => {
    expect(isCountdownWarning(61)).toBe(false);
    expect(isCountdownWarning(60)).toBe(true);
    expect(isCountdownWarning(0)).toBe(false);
  });
});
