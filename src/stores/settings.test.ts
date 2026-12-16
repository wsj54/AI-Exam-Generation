import { beforeEach, describe, expect, it, vi } from "vitest";

const callMock = vi.fn();

vi.mock("@/services/ipc", () => ({
  call: (...args: unknown[]) => callMock(...args),
}));

import { resetSettingsStore, useSettingsStore } from "./settings";

const snapshot = {
  model_configs: [
    {
      id: "c1",
      name: "默认配置",
      base_url: "https://api.example.com/v1",
      model: "demo-model",
      purposes: ["chat"],
      created_at: "0",
      updated_at: "0",
    },
  ],
  settings: { image_max_width: 800, listen_default_plays: 2 },
};

describe("设置状态切片（AI-103）", () => {
  beforeEach(() => {
    callMock.mockReset();
    resetSettingsStore();
  });

  it("refresh 调 settings_get 并缓存快照", async () => {
    callMock.mockResolvedValueOnce(snapshot);

    await useSettingsStore.getState().refresh();

    expect(callMock).toHaveBeenCalledWith("settings_get");
    const state = useSettingsStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.modelConfigs).toHaveLength(1);
    expect(state.appSettings.image_max_width).toBe(800);
  });

  it("upsertConfig 调用 settings_upsert_model_config 并刷新列表", async () => {
    callMock.mockResolvedValueOnce(snapshot.model_configs[0]);
    callMock.mockResolvedValueOnce(snapshot);

    const saved = await useSettingsStore.getState().upsertConfig({
      id: null,
      name: "默认配置",
      base_url: "https://api.example.com/v1",
      model: "demo-model",
      purposes: ["chat"],
      api_key: "sk-test",
    });

    expect(saved.id).toBe("c1");
    expect(callMock).toHaveBeenNthCalledWith(1, "settings_upsert_model_config", {
      input: {
        id: null,
        name: "默认配置",
        base_url: "https://api.example.com/v1",
        model: "demo-model",
        purposes: ["chat"],
        api_key: "sk-test",
      },
    });
    expect(callMock).toHaveBeenNthCalledWith(2, "settings_get");
  });

  it("bindPurposes 使用后端约定的 config_id 与 purposes 字段", async () => {
    callMock.mockResolvedValueOnce({ ok: true });
    callMock.mockResolvedValueOnce(snapshot);

    await useSettingsStore.getState().bindPurposes("c1", ["grading"]);

    expect(callMock).toHaveBeenNthCalledWith(1, "settings_bind_purposes", {
      config_id: "c1",
      purposes: ["grading"],
    });
  });

  it("testConnection 使用 config_id 并在失败时向上抛出", async () => {
    const failure = new Error("连接失败");
    callMock.mockRejectedValueOnce(failure);

    await expect(
      useSettingsStore.getState().testConnection("c1"),
    ).rejects.toThrow("连接失败");

    expect(callMock).toHaveBeenCalledWith("settings_test_connection", {
      config_id: "c1",
    });
  });

  it("saveAppSettings 传 settings 并刷新", async () => {
    callMock.mockResolvedValueOnce({ ok: true });
    callMock.mockResolvedValueOnce(snapshot);

    await useSettingsStore
      .getState()
      .saveAppSettings({ image_max_width: 960, listen_default_plays: 3 });

    expect(callMock).toHaveBeenNthCalledWith(1, "settings_update", {
      settings: { image_max_width: 960, listen_default_plays: 3 },
    });
    expect(callMock).toHaveBeenNthCalledWith(2, "settings_get");
  });
});
