import { useState, type FormEvent } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import Modal from "@/shared/components/Modal";
import type { ModelConfig, ModelPurpose } from "@/types/ipc";
import { useSettingsStore } from "@/stores/settings";
import {
  PURPOSE_LABELS,
  PURPOSE_OPTIONS,
  emptyForm,
  formFromConfig,
  toConfigInput,
  validateModelConfigForm,
  type ModelConfigFormValues,
} from "./validation";

interface Props {
  initial: ModelConfig | null;
  onSaved: (config: ModelConfig) => void;
  onCancel: () => void;
}

const FORM_ID = "model-config-form";

/** 模型配置新增/编辑弹窗（PG-006）：密钥仅在写入时输入，编辑不回显明文。 */
export default function ModelConfigForm({ initial, onSaved, onCancel }: Props) {
  const [values, setValues] = useState<ModelConfigFormValues>(() =>
    initial ? formFromConfig(initial) : emptyForm(),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  const upsertConfig = useSettingsStore((state) => state.upsertConfig);

  function update<K extends keyof ModelConfigFormValues>(
    key: K,
    value: ModelConfigFormValues[K],
  ) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function togglePurpose(purpose: ModelPurpose, checked: boolean) {
    setValues((prev) => ({
      ...prev,
      purposes: checked
        ? PURPOSE_OPTIONS.filter(
            (item) => item === purpose || prev.purposes.includes(item),
          )
        : prev.purposes.filter((item) => item !== purpose),
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const formErrors = validateModelConfigForm(values);
    setErrors(formErrors);
    if (formErrors.length > 0) {
      return;
    }

    setSubmitting(true);
    try {
      const saved = await upsertConfig(toConfigInput(values));
      onSaved(saved);
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={initial ? "编辑配置" : "新增配置"}
      wide
      onClose={onCancel}
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onCancel}
            disabled={submitting}
          >
            取消
          </button>
          <button
            type="submit"
            form={FORM_ID}
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting ? "保存中…" : "保存"}
          </button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="cfgName">名称</label>
          <input
            id="cfgName"
            className="input"
            value={values.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="例如：DeepSeek 官方"
          />
        </div>

        <div className="field">
          <label htmlFor="cfgBase">接口地址 base</label>
          <input
            id="cfgBase"
            className="input"
            value={values.base_url}
            onChange={(e) => update("base_url", e.target.value)}
            placeholder="https://api.example.com/v1"
          />
        </div>

        <div className="field">
          <label htmlFor="cfgModel">模型标识 model</label>
          <input
            id="cfgModel"
            className="input"
            value={values.model}
            onChange={(e) => update("model", e.target.value)}
            placeholder="例如：deepseek-chat"
          />
        </div>

        <div className="field">
          <label htmlFor="cfgKey">API Key</label>
          <input
            id="cfgKey"
            className="input"
            type="password"
            value={values.api_key}
            onChange={(e) => update("api_key", e.target.value)}
            placeholder={initial ? "留空则保持不变" : "请输入 API Key"}
            autoComplete="new-password"
          />
          <div className="hint">保存后仅显示掩码，不明文回显（BR-017）</div>
        </div>

        <div className="field">
          <label>用途绑定</label>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {PURPOSE_OPTIONS.map((purpose) => (
              <label
                key={purpose}
                className="check-line"
                style={{ marginBottom: 0 }}
              >
                <input
                  type="checkbox"
                  checked={values.purposes.includes(purpose)}
                  onChange={(e) => togglePurpose(purpose, e.target.checked)}
                />
                {PURPOSE_LABELS[purpose]}
              </label>
            ))}
          </div>
        </div>

        {errors.length > 0 && (
          <div className="missing-tip" role="alert">
            <Icon name="alert" />
            <span>{errors.join("；")}</span>
          </div>
        )}
        {submitError !== null && <ErrorNotice error={submitError} />}
      </form>
    </Modal>
  );
}
