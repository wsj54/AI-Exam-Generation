import { describe, expect, it } from "vitest";
import { buildEditedQuestion, editFormFromItem } from "./gradingLogic";

describe("改题表单转换（AI-503）", () => {
  it("单选题需要选项与答案", () => {
    const result = buildEditedQuestion("q1", {
      type: "single_choice",
      score: "3",
      stem: "题干",
      optionsText: "A. 甲\nB. 乙",
      answerText: "A",
      criteriaText: "",
    });
    expect(result).toEqual({
      question: {
        id: "q1",
        type: "single_choice",
        score: 3,
        stem: "题干",
        options: ["A. 甲", "B. 乙"],
        answer: "A",
      },
    });
  });

  it("单选题选项不足时报错", () => {
    const result = buildEditedQuestion("q1", {
      type: "single_choice",
      score: "3",
      stem: "题干",
      optionsText: "A. 甲",
      answerText: "A",
      criteriaText: "",
    });
    expect("error" in result).toBe(true);
  });

  it("填空题答案逐行转为数组", () => {
    const result = buildEditedQuestion("q2", {
      type: "fill_in_blank",
      score: "4",
      stem: "____ 与 ____",
      optionsText: "",
      answerText: "3e8\n340",
      criteriaText: "",
    });
    expect(result).toEqual({
      question: {
        id: "q2",
        type: "fill_in_blank",
        score: 4,
        stem: "____ 与 ____",
        answer: ["3e8", "340"],
      },
    });
  });

  it("主观题必须有评分标准", () => {
    const missing = buildEditedQuestion("q3", {
      type: "short_answer",
      score: "6",
      stem: "简述",
      optionsText: "",
      answerText: "答案",
      criteriaText: "  ",
    });
    expect("error" in missing).toBe(true);

    const ok = buildEditedQuestion("q3", {
      type: "short_answer",
      score: "6",
      stem: "简述",
      optionsText: "",
      answerText: "答案",
      criteriaText: "按要点给分",
    });
    expect("question" in ok).toBe(true);
  });

  it("分值与题干非法时报错", () => {
    const base = {
      type: "essay" as const,
      score: "0",
      stem: "题干",
      optionsText: "",
      answerText: "答案",
      criteriaText: "标准",
    };
    expect("error" in buildEditedQuestion("q4", base)).toBe(true);
    expect(
      "error" in buildEditedQuestion("q4", { ...base, score: "5", stem: " " }),
    ).toBe(true);
  });

  it("编辑表单回填填空题答案", () => {
    const form = editFormFromItem(
      "fill_in_blank",
      4,
      "____ 与 ____",
      undefined,
      "3e8；340",
      "",
    );
    expect(form.answerText).toBe("3e8\n340");
  });
});
