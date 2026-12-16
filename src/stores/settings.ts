import { create } from "zustand";
import { call } from "@/services/ipc";
import { DEFAULT_APP_SETTINGS } from "@/features/settings/validation";
import type {
  AppSettings,
  ModelConfig,
  ModelConfigInput,
  ModelPurpose,
  OkResponse,
  SettingsSnapshot,
} from "@/types/ipc";

interface SettingsState {
  loaded: boolean;
  loading: boolean;
  modelConfigs: ModelConfig[];
  appSettings: AppSettings;
  refresh: () => Promise<void>;
  upsertConfig: (input: ModelConfigInput) => Promise<ModelConfig>;
  removeConfig: (id: string) => Promise<void>;
  bindPurposes: (configId: string, purposes: ModelPurpose[]) => Promise<void>;
  saveAppSettings: (settings: AppSettings) => Promise<void>;
  testConnection: (configId: string) => Promise<void>;
}

/** 设置页状态切片（DEC-009）：只缓存快照与调用方法，校验逻辑在 validation.ts。 */
export const useSettingsStore = create<SettingsState>((set, get) => ({
  loaded: false,
  loading: false,
  modelConfigs: [],
  appSettings: DEFAULT_APP_SETTINGS,

  refresh: async () => {
    set({ loading: true });
    try {
      const snapshot = await call<SettingsSnapshot>("settings_get");
      set({
        modelConfigs: snapshot.model_configs,
        appSettings: snapshot.settings,
        loaded: true,
      });
    } finally {
      set({ loading: false });
    }
  },

  upsertConfig: async (input) => {
    const saved = await call<ModelConfig>("settings_upsert_model_config", {
      input,
    });
    await get().refresh();
    return saved;
  },

  removeConfig: async (id) => {
    await call<OkResponse>("settings_delete_model_config", { id });
    await get().refresh();
  },

  bindPurposes: async (configId, purposes) => {
    await call<OkResponse>("settings_bind_purposes", {
      config_id: configId,
      purposes,
    });
    await get().refresh();
  },

  saveAppSettings: async (settings) => {
    await call<OkResponse>("settings_update", { settings });
    await get().refresh();
  },

  testConnection: async (configId) => {
    await call<OkResponse>("settings_test_connection", {
      config_id: configId,
    });
  },
}));

/** 测试与切换页面时恢复初始状态。 */
export function resetSettingsStore(): void {
  useSettingsStore.setState({
    loaded: false,
    loading: false,
    modelConfigs: [],
    appSettings: DEFAULT_APP_SETTINGS,
  });
}
