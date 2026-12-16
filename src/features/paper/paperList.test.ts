import { describe, expect, it } from "vitest";
import type { PaperSummary } from "@/types/ipc";
import { filterPapers, groupPapers } from "./paperList";

function paper(overrides: Partial<PaperSummary>): PaperSummary {
  return {
    id: "p1",
    name: "数学期中卷",
    stage: "初中",
    subject: "数学",
    difficulty: "中等",
    total_score: 100,
    duration_minutes: 90,
    has_draft: false,
    updated_at: "2026-12-16T00:00:00Z",
    ...overrides,
  };
}

describe("试卷库列表过滤与分组（TASK-202 / PG-001）", () => {
  const papers = [
    paper({ id: "p1", name: "数学期中卷", stage: "初中", subject: "数学" }),
    paper({ id: "p2", name: "物理单元卷", stage: "高中", subject: "物理" }),
    paper({ id: "p3", name: "数学单元卷", stage: "高中", subject: "数学" }),
  ];

  it("空关键词返回全部", () => {
    expect(filterPapers(papers, "   ")).toHaveLength(3);
  });

  it("按名称过滤", () => {
    const result = filterPapers(papers, "物理");
    expect(result.map((p) => p.id)).toEqual(["p2"]);
  });

  it("按学习阶段或科目过滤", () => {
    expect(filterPapers(papers, "高中").map((p) => p.id)).toEqual(["p2", "p3"]);
    expect(filterPapers(papers, "数学").map((p) => p.id)).toEqual(["p1", "p3"]);
  });

  it("不区分大小写", () => {
    const withEnglish = [paper({ id: "p4", name: "English Test" })];
    expect(filterPapers(withEnglish, "english")).toHaveLength(1);
  });

  it("无命中返回空数组", () => {
    expect(filterPapers(papers, "化学")).toEqual([]);
  });

  it("按学习阶段/科目分组并保持顺序", () => {
    const groups = groupPapers(papers);
    expect(groups.map((g) => `${g.stage}/${g.subject}`)).toEqual([
      "初中/数学",
      "高中/物理",
      "高中/数学",
    ]);
    expect(groups.flatMap((g) => g.papers.map((p) => p.id))).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("同组内合并多份试卷", () => {
    const duplicated = [
      paper({ id: "a", stage: "初中", subject: "数学" }),
      paper({ id: "b", stage: "初中", subject: "数学" }),
    ];
    const groups = groupPapers(duplicated);
    expect(groups).toHaveLength(1);
    expect(groups[0].papers.map((p) => p.id)).toEqual(["a", "b"]);
  });
});
