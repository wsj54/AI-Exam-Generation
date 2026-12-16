import { describe, expect, it } from "vitest";

/**
 * INFRA-001 冒烟测试：验证 Vitest 与前端工程可运行。
 * 业务逻辑测试随各功能任务补充（核心规则须带 FR/BR 编号，见 DEVELOPMENT_APPROACH 6.5）。
 */
describe("前端测试环境", () => {
  it("测试运行器可执行断言", () => {
    expect(typeof import.meta.env.MODE).toBe("string");
  });
});
