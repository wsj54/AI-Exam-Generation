import type { AppSettings, ModelConfigInput, ModelPurpose } from "@/types/ipc";

/** 用途显示名（BR-014 三类用途）。 */
export const PURPOSE_LABELS: Record<ModelPurpose, string> = {
  chat: "聊天对话",
  generation: "出卷与核验",
  grading: "判分",
};

/** 固定展示顺序。 */
export const PURPOSE_OPTIONS: ModelPurpose[] = ["chat", "generation", "grading"];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  image_max_width: 800,
  listen_default_plays: 2,
};

export const IMAGE_WIDTH_RANGE = { min: 100, max: 2000 } as const;
export const LISTEN_PLAYS_RANGE = { min: 1, max: 5 } as const;

/** 模型配置表单值（密钥仅在新增时或编辑时主动填写才提交）。 */
export interface ModelConfigFormValues {
  id: string | null;
  name: string;
  base_url: string;
  model: string;
  purposes: ModelPurpose[];
  api_key: string;
}

export function emptyForm(): ModelConfigFormValues {
  return {
    id: null,
    name: "",
    base_url: "",
    model: "",
    purposes: [],
    api_key: "",
  };
}

/** 由已保存配置生成编辑表单：不回填密钥明文。 */
export function formFromConfig(config: {
  id: string;
  name: string;
  base_url: string;
  model: string;
  purposes: ModelPurpose[];
}): ModelConfigFormValues {
  return {
    id: config.id,
    name: config.name,
    base_url: config.base_url,
    model: config.model,
    purposes: [...config.purposes],
    api_key: "",
  };
}

/** 转为后端入参；编辑时留空密钥传 null，表示不修改。 */
export function toConfigInput(values: ModelConfigFormValues): ModelConfigInput {
  const key = values.api_key.trim();
  return {
    id: values.id,
    name: values.name.trim(),
    base_url: values.base_url.trim(),
    model: values.model.trim(),
    purposes: values.purposes,
    api_key: key.length > 0 ? key : null,
  };
}

/** 表单级即时校验（INT-P07）；业务校验仍以后端为准。 */
export function validateModelConfigForm(values: ModelConfigFormValues): string[] {
  const errors: string[] = [];

  if (values.name.trim().length === 0) {
    errors.push("请填写配置名称");
  }
  const url = values.base_url.trim();
  if (url.length === 0) {
    errors.push("请填写接口地址");
  } else if (!url.startsWith("https://")) {
    errors.push("接口地址必须以 https:// 开头");
  }
  if (values.model.trim().length === 0) {
    errors.push("请填写模型标识");
  }
  if (values.id === null && values.api_key.trim().length === 0) {
    errors.push("新建配置必须填写 API Key");
  }

  return errors;
}

/** 全局设置校验：与后端范围一致，避免无谓往返。 */
export function validateAppSettings(settings: AppSettings): string[] {
  const errors: string[] = [];

  if (
    !Number.isInteger(settings.image_max_width) ||
    settings.image_max_width < IMAGE_WIDTH_RANGE.min ||
    settings.image_max_width > IMAGE_WIDTH_RANGE.max
  ) {
    errors.push(
      `图片最大宽度需为 ${IMAGE_WIDTH_RANGE.min}～${IMAGE_WIDTH_RANGE.max} 之间的整数`,
    );
  }
  if (
    !Number.isInteger(settings.listen_default_plays) ||
    settings.listen_default_plays < LISTEN_PLAYS_RANGE.min ||
    settings.listen_default_plays > LISTEN_PLAYS_RANGE.max
  ) {
    errors.push(
      `听力默认播放次数需为 ${LISTEN_PLAYS_RANGE.min}～${LISTEN_PLAYS_RANGE.max} 之间的整数`,
    );
  }

  return errors;
}
