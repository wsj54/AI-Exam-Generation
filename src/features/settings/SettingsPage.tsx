import { useEffect, useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Toast from "@/shared/components/Toast";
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
      <>
        <div className="page-head reveal">
          <div>
            <h1 className="page-title">设置</h1>
            <div className="page-sub">模型配置 · 全局显示与播放</div>
          </div>
        </div>
        <div className="card grade-progress reveal">
          <div className="spinner" />
          加载中…
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head reveal">
        <div>
          <h1 className="page-title">设置</h1>
          <div className="page-sub">模型配置 · 全局显示与播放</div>
        </div>
      </div>

      {loadError !== null && <ErrorNotice error={loadError} />}
      {notice !== null && <Toast message={notice} onDone={() => setNotice(null)} />}

      <ModelConfigSection onNotice={handleNotice} />
      <GlobalSettingsSection onNotice={handleNotice} />
    </>
  );
}
