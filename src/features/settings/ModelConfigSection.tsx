import { useState } from "react";
import ConfirmDialog from "@/shared/components/ConfirmDialog";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
import type { ModelConfig } from "@/types/ipc";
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
  const testConnection = useSettingsStore((state) => state.testConnection);

  const [editing, setEditing] = useState<ModelConfig | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<ModelConfig | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  function closeForm() {
    setEditing(null);
  }

  function handleSaved(saved: ModelConfig) {
    setEditing(null);
    setActionError(null);
    onNotice(`配置「${saved.name}」已保存`);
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
      setDeleteTarget(null);
      onNotice(`已删除配置：${config.name}`);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head reveal" style={{ animationDelay: "40ms" }}>
        <div className="section-title">模型配置</div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setEditing("new")}
            disabled={editing !== null}
          >
            <Icon name="plus" />
            新增配置
          </button>
        </div>
      </div>

      {actionError !== null && <ErrorNotice error={actionError} />}

      <div className="card reveal" style={{ animationDelay: "80ms" }}>
        {modelConfigs.length === 0 ? (
          <div className="empty">
            <Icon name="settings" />
            <b>还没有模型配置</b>
            <span>点击右上角「新增配置」，添加一个模型服务。</span>
          </div>
        ) : (
          modelConfigs.map((config) => (
            <div key={config.id} className="cfg-card">
              <div className="cfg-main">
                <b>{config.name}</b>
                <div className="cfg-uses">
                  {PURPOSE_OPTIONS.map((purpose) => (
                    <span
                      key={purpose}
                      className={
                        config.purposes.includes(purpose)
                          ? "tag t-primary"
                          : "tag t-mute"
                      }
                    >
                      {PURPOSE_LABELS[purpose]}
                    </span>
                  ))}
                </div>
                <div className="cfg-base">
                  {config.base_url} · {config.model}
                </div>
                <div className="key-mask">
                  <Icon name="key" /> 密钥已保存，仅显示掩码
                </div>
              </div>
              <div>
                <button
                  type="button"
                  className="icon-btn"
                  title={testingId === config.id ? "测试中…" : "测试连接"}
                  aria-label="测试连接"
                  onClick={() => void handleTestConnection(config)}
                  disabled={testingId === config.id || busyId === config.id}
                >
                  <Icon name="refresh" />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="编辑"
                  aria-label="编辑"
                  onClick={() => setEditing(config)}
                  disabled={editing !== null}
                >
                  <Icon name="pencil" />
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  title="删除"
                  aria-label="删除"
                  onClick={() => {
                    setActionError(null);
                    setDeleteTarget(config);
                  }}
                  disabled={busyId !== null}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editing !== null && (
        <ModelConfigForm
          initial={editing === "new" ? null : editing}
          onSaved={handleSaved}
          onCancel={closeForm}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="删除配置"
          message="删除后该配置绑定的用途将回到未绑定状态，进入对应功能时会提示去设置。"
          confirmText="删除"
          danger
          onConfirm={() => void handleConfirmDelete(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}
