import { describe, expect, it } from "vitest";
import { IpcError, errorMessage, isApiErrorPayload, toIpcError } from "./errors";

describe("IPC 错误解析（ARCH 7.5 / DEC-019）", () => {
  it("结构化错误保留 code、message 与 retryable", () => {
    const err = toIpcError({
      code: "NETWORK_UNAVAILABLE",
      message: "网络不可用，请检查网络连接后重试",
      retryable: true,
    });

    expect(err).toBeInstanceOf(IpcError);
    expect(err.code).toBe("NETWORK_UNAVAILABLE");
    expect(err.retryable).toBe(true);
    expect(errorMessage(err)).toBe("网络不可用，请检查网络连接后重试");
  });

  it("未注册命令等字符串错误归一化为 INTERNAL 且不可重试", () => {
    const err = toIpcError("Command settings_get not found");

    expect(err.code).toBe("INTERNAL");
    expect(err.retryable).toBe(false);
    expect(err.message).toBe("Command settings_get not found");
  });

  it("无法识别的对象不丢失提示能力", () => {
    const err = toIpcError({ unexpected: true });

    expect(err.code).toBe("INTERNAL");
    expect(err.message.length).toBeGreaterThan(0);
  });

  it("错误码不在契约内时拒绝识别为 ApiError", () => {
    expect(
      isApiErrorPayload({ code: "SOMETHING_ELSE", message: "x", retryable: false }),
    ).toBe(false);
  });

  it("IpcError 可还原为后端契约结构", () => {
    const payload = toIpcError({
      code: "NO_MODEL_BOUND",
      message: "尚未配置该用途的模型，请到设置中绑定",
      retryable: false,
    }).toPayload();

    expect(payload).toEqual({
      code: "NO_MODEL_BOUND",
      message: "尚未配置该用途的模型，请到设置中绑定",
      retryable: false,
      details: undefined,
    });
  });
});
