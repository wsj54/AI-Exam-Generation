import { useEffect, useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { useSettingsStore } from "@/stores/settings";
import GlobalSettingsSection from "./GlobalSettingsSection";
import ModelConfigSection from "./ModelConfigSection";

/** PG-006 设置：模型配置管理（三用途绑定）与全局设置（AI-103）。 */
export default function SettingsPage() {
  const loading = useSettingsStore((state) => state.loading);
  const loaded = useSettingsStore((state) => state.loaded);
  const refresh = useSettingsStore((state) => state.refresh);

  const [loadError, setLoadError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    refresh().catch((err) => {
      if (active) {
        setLoadError(err);
      }
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  function handleNotice(message: string) {
    setNotice(message);
  }

  if (!loaded && loading) {
    return (
      <section className="page">
        <header className="page__header">
          <h2>设置</h2>
        </header>
        <p className="page__hint">加载中…</p>
      </section>
    );
  }

  return (
    <section className="page">
      <header className="page__header">
        <h2>设置</h2>
      </header>

      {loadError !== null && <ErrorNotice error={loadError} />}
      {notice !== null && (
        <p className="settings-notice" role="status">
          {notice}
        </p>
      )}

      <ModelConfigSection onNotice={handleNotice} />
      <GlobalSettingsSection onNotice={handleNotice} />
    </section>
  );
}
