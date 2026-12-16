import { useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import type { ModelConfig, ModelPurpose } from "@/types/ipc";
import { useSettingsStore } from "@/stores/settings";
import ModelConfigForm from "./ModelConfigForm";
import { PURPOSE_LABELS, PURPOSE_OPTIONS } from "./validation";

interface Props {
  onNotice: (message: string) => void;
}

/** 模型配置列表与操作（PG-006）：增删改、用途勾选绑定、测试连接、删除二次确认。 */
export default function ModelConfigSection({ onNotice }: Props) {
  const modelConfigs = useSettingsStore((state) => state.modelConfigs);
  const removeConfig = useSettingsStore((state) => state.removeConfig);
  const bindPurposes = useSettingsStore((state) => state.bindPurposes);
  const testConnection = useSettingsStore((state) => state.testConnection);

  const [editing, setEditing] = useState<ModelConfig | null | "new">(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  function closeForm() {
    setEditing(null);
  }

  async function handleSaved(saved: ModelConfig) {
    setEditing(null);
    setActionError(null);
    onNotice(`配置「${saved.name}」已保存`);
  }

  async function handleTogglePurpose(config: ModelConfig, purpose: ModelPurpose) {
    setActionError(null);
    const next = config.purposes.includes(purpose)
      ? config.purposes.filter((item) => item !== purpose)
      : PURPOSE_OPTIONS.filter(
          (item) => item === purpose || config.purposes.includes(item),
        );

    setBusyId(config.id);
    try {
      await bindPurposes(config.id, next);
      onNotice(`「${config.name}」的用途绑定已更新`);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  async function handleTestConnection(config: ModelConfig) {
    setActionError(null);
    setTestingId(config.id);
    try {
      await testConnection(config.id);
      onNotice(`「${config.name}」连接成功`);
    } catch (err) {
      setActionError(err);
    } finally {
      setTestingId(null);
    }
  }

  async function handleConfirmDelete(config: ModelConfig) {
    setActionError(null);
    setBusyId(config.id);
    try {
      await removeConfig(config.id);
      setConfirmDeleteId(null);
      onNotice(`已删除配置「${config.name}」`);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="settings-section">
      <div className="settings-section__header">
        <h3>模型配置</h3>
        <button
          type="button"
          onClick={() => setEditing("new")}
          disabled={editing !== null}
        >
          新增配置
        </button>
      </div>

      {editing !== null && (
        <ModelConfigForm
          initial={editing === "new" ? null : editing}
          onSaved={handleSaved}
          onCancel={closeForm}
        />
      )}

      {actionError !== null && <ErrorNotice error={actionError} />}

      {modelConfigs.length === 0 ? (
        <p className="page__hint">
          还没有模型配置。点击「新增配置」添加 OpenAI 兼容接口，并绑定到聊天、出卷或判分用途。
        </p>
      ) : (
        <ul className="config-list">
          {modelConfigs.map((config) => (
            <li key={config.id} className="config-card">
              <div className="config-card__main">
                <strong>{config.name}</strong>
                <span className="page__meta">
                  {config.model} · {config.base_url}
                </span>
                <div className="config-card__purposes">
                  {PURPOSE_OPTIONS.map((purpose) => (
                    <label key={purpose} className="checkbox">
                      <input
                        type="checkbox"
                        checked={config.purposes.includes(purpose)}
                        disabled={busyId === config.id}
                        onChange={() => handleTogglePurpose(config, purpose)}
                      />
                      {PURPOSE_LABELS[purpose]}
                    </label>
                  ))}
                </div>
              </div>

              <div className="config-card__actions">
                <button
                  type="button"
                  onClick={() => handleTestConnection(config)}
                  disabled={testingId === config.id || busyId === config.id}
                >
                  {testingId === config.id ? "测试中…" : "测试连接"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(config)}
                  disabled={editing !== null}
                >
                  编辑
                </button>
                {confirmDeleteId === config.id ? (
                  <>
                    <span className="page__meta">确认删除？</span>
                    <button
                      type="button"
                      onClick={() => handleConfirmDelete(config)}
                      disabled={busyId === config.id}
                    >
                      确认删除
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      disabled={busyId === config.id}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(config.id)}
                    disabled={busyId !== null}
                  >
                    删除
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
