import { describe, expect, it } from "vitest";
import {
  emptyGenerationForm,
  frameworkTotal,
  isGeneratingStatus,
  missingFieldsText,
  toStartInput,
} from "./generationLogic";

describe("出卷页纯逻辑（AI-303）", () => {
  it("空表单转换为缺失入参（字段为 null）", () => {
    const input = toStartInput(emptyGenerationForm());
    expect(input.stage).toBeNull();
    expect(input.subject).toBeNull();
    expect(input.total_score).toBeNull();
    expect(input.duration_minutes).toBeNull();
    expect(input.difficulty).toBeNull();
    expect(input.sections).toBeNull();
    expect(input.has_listening).toBe(false);
    expect(input.listen_max_plays).toBeNull();
  });

  it("完整表单转换为数值参数", () => {
    const form = {
      ...emptyGenerationForm(),
      stage: " 初中 ",
      subject: "物理",
      total_score: "100",
      duration_minutes: "90",
      difficulty: "中等",
      has_listening: true,
      listen_max_plays: "3",
    };
    form.sections = [{ type: "single_choice", count: "10", score_per_question: "10" }];

    const input = toStartInput(form);
    expect(input.stage).toBe("初中");
    expect(input.total_score).toBe(100);
    expect(input.duration_minutes).toBe(90);
    expect(input.sections).toEqual([
      { type: "single_choice", count: 10, score_per_question: 10 },
    ]);
    expect(input.has_listening).toBe(true);
    expect(input.listen_max_plays).toBe(3);
  });

  it("不完整的题型行不发送，避免误报数量异常", () => {
    const form = {
      ...emptyGenerationForm(),
      sections: [
        { type: "single_choice", count: "10", score_per_question: "" },
        { type: "short_answer", count: "2", score_per_question: "10" },
      ],
    };
    const input = toStartInput(form);
    expect(input.sections).toEqual([
      { type: "short_answer", count: 2, score_per_question: 10 },
    ]);
  });

  it("缺失字段转换为中文提示", () => {
    expect(missingFieldsText(["stage", "total_score", "unknown"])).toBe(
      "学习阶段、总分、unknown",
    );
  });

  it("框架总分计算", () => {
    expect(
      frameworkTotal([
        { section: "一", type: "single_choice", count: 10, score_per_question: 3.5 },
        { section: "二", type: "essay", count: 2, score_per_question: 15 },
      ]),
    ).toBe(65);
  });

  it("识别进行中状态", () => {
    expect(isGeneratingStatus("generating_framework")).toBe(true);
    expect(isGeneratingStatus("generating_paper")).toBe(true);
    expect(isGeneratingStatus("framework_ready")).toBe(false);
  });
});
