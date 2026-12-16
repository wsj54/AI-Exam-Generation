import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  emptyForm,
  formFromConfig,
  toConfigInput,
  validateAppSettings,
  validateModelConfigForm,
} from "./validation";

function validForm() {
  return {
    ...emptyForm(),
    name: "默认配置",
    base_url: "https://api.example.com/v1",
    model: "example-model",
    purposes: ["chat" as const],
    api_key: "sk-test",
  };
}

describe("模型配置表单校验（AI-103 / API-017）", () => {
  it("合法新建表单没有错误", () => {
    expect(validateModelConfigForm(validForm())).toEqual([]);
  });

  it("名称、接口地址、模型标识必填", () => {
    const errors = validateModelConfigForm({
      ...emptyForm(),
      api_key: "sk-test",
    });
    expect(errors).toHaveLength(3);
  });

  it("接口地址必须是 https", () => {
    const errors = validateModelConfigForm({
      ...validForm(),
      base_url: "http://api.example.com",
    });
    expect(errors.some((e) => e.includes("https://"))).toBe(true);
  });

  it("新建时缺少 API Key 被拦截", () => {
    const errors = validateModelConfigForm({ ...validForm(), api_key: "  " });
    expect(errors.some((e) => e.includes("API Key"))).toBe(true);
  });

  it("编辑时允许留空密钥", () => {
    const values = {
      ...formFromConfig({
        id: "c1",
        name: "旧配置",
        base_url: "https://api.example.com",
        model: "m",
        purposes: ["chat"],
      }),
      api_key: "",
    };
    expect(validateModelConfigForm(values)).toEqual([]);
  });

  it("编辑表单不回填密钥明文", () => {
    const form = formFromConfig({
      id: "c1",
      name: "旧配置",
      base_url: "https://api.example.com",
      model: "m",
      purposes: ["grading"],
    });
    expect(form.api_key).toBe("");
    expect(toConfigInput(form).api_key).toBeNull();
  });

  it("toConfigInput 清理首尾空白并在填写时保留密钥", () => {
    const input = toConfigInput({
      ...validForm(),
      name: "  名称  ",
      api_key: "  sk-abc  ",
    });
    expect(input.name).toBe("名称");
    expect(input.api_key).toBe("sk-abc");
    expect(input.id).toBeNull();
  });
});

describe("全局设置校验（BR-013 / BR-012）", () => {
  it("默认值合法", () => {
    expect(validateAppSettings(DEFAULT_APP_SETTINGS)).toEqual([]);
  });

  it("超出范围时报错", () => {
    expect(
      validateAppSettings({ image_max_width: 50, listen_default_plays: 2 }),
    ).toHaveLength(1);
    expect(
      validateAppSettings({ image_max_width: 800, listen_default_plays: 9 }),
    ).toHaveLength(1);
  });

  it("非整数时报错", () => {
    expect(
      validateAppSettings({ image_max_width: 800.5, listen_default_plays: 2 }),
    ).toHaveLength(1);
  });
});
