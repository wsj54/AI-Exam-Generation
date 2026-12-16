import { useState, type FormEvent } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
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

/** 模型配置新增/编辑表单（PG-006）：密钥仅在写入时输入，编辑不回显明文。 */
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
    <form className="settings-form" onSubmit={handleSubmit}>
      <h4>{initial ? `编辑配置：${initial.name}` : "新增模型配置"}</h4>

      <label className="field">
        <span>配置名称</span>
        <input
          type="text"
          value={values.name}
          onChange={(e) => update("name", e.target.value)}
          placeholder="例如：默认配置"
        />
      </label>

      <label className="field">
        <span>接口地址（仅 HTTPS）</span>
        <input
          type="text"
          value={values.base_url}
          onChange={(e) => update("base_url", e.target.value)}
          placeholder="https://api.example.com/v1"
        />
      </label>

      <label className="field">
        <span>模型标识</span>
        <input
          type="text"
          value={values.model}
          onChange={(e) => update("model", e.target.value)}
          placeholder="例如：deepseek-v4-pro"
        />
      </label>

      <fieldset className="field">
        <legend>绑定用途</legend>
        <div className="settings-form__purposes">
          {PURPOSE_OPTIONS.map((purpose) => (
            <label key={purpose} className="checkbox">
              <input
                type="checkbox"
                checked={values.purposes.includes(purpose)}
                onChange={(e) => togglePurpose(purpose, e.target.checked)}
              />
              {PURPOSE_LABELS[purpose]}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="field">
        <span>API Key</span>
        <input
          type="password"
          value={values.api_key}
          onChange={(e) => update("api_key", e.target.value)}
          placeholder={initial ? "留空表示不修改密钥" : "请输入 API Key"}
          autoComplete="new-password"
        />
        <small className="page__hint">密钥保存在 Windows 凭据管理器，界面不回显明文。</small>
      </label>

      {errors.length > 0 && (
        <ul className="form-errors" role="alert">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {submitError !== null && <ErrorNotice error={submitError} />}

      <div className="page__actions">
        <button type="submit" disabled={submitting}>
          {submitting ? "保存中…" : "保存"}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting}>
          取消
        </button>
      </div>
    </form>
  );
}
