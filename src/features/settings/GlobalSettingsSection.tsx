import { useEffect, useState, type FormEvent } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import { useSettingsStore } from "@/stores/settings";
import {
  IMAGE_WIDTH_RANGE,
  LISTEN_PLAYS_RANGE,
  validateAppSettings,
} from "./validation";

interface Props {
  onNotice: (message: string) => void;
}

/** 全局设置（PG-006）：图片显示上限与听力默认播放次数（BR-013 / BR-012）。 */
export default function GlobalSettingsSection({ onNotice }: Props) {
  const appSettings = useSettingsStore((state) => state.appSettings);
  const saveAppSettings = useSettingsStore((state) => state.saveAppSettings);

  const [imageWidth, setImageWidth] = useState(String(appSettings.image_max_width));
  const [listenPlays, setListenPlays] = useState(
    String(appSettings.listen_default_plays),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  // 快照刷新后同步输入框
  useEffect(() => {
    setImageWidth(String(appSettings.image_max_width));
    setListenPlays(String(appSettings.listen_default_plays));
  }, [appSettings]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const next = {
      image_max_width: Number(imageWidth),
      listen_default_plays: Number(listenPlays),
    };
    const formErrors = validateAppSettings(next);
    setErrors(formErrors);
    if (formErrors.length > 0) {
      return;
    }

    setSaving(true);
    try {
      await saveAppSettings(next);
      onNotice("全局设置已保存");
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-section">
      <div className="settings-section__header">
        <h3>全局设置</h3>
      </div>

      <form className="settings-form" onSubmit={handleSubmit}>
        <label className="field">
          <span>
            图片最大显示宽度（{IMAGE_WIDTH_RANGE.min}～{IMAGE_WIDTH_RANGE.max} 像素，默认 800）
          </span>
          <input
            type="number"
            min={IMAGE_WIDTH_RANGE.min}
            max={IMAGE_WIDTH_RANGE.max}
            value={imageWidth}
            onChange={(e) => setImageWidth(e.target.value)}
          />
        </label>

        <label className="field">
          <span>
            听力默认播放次数（{LISTEN_PLAYS_RANGE.min}～{LISTEN_PLAYS_RANGE.max} 次，默认 2）
          </span>
          <input
            type="number"
            min={LISTEN_PLAYS_RANGE.min}
            max={LISTEN_PLAYS_RANGE.max}
            value={listenPlays}
            onChange={(e) => setListenPlays(e.target.value)}
          />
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
          <button type="submit" disabled={saving}>
            {saving ? "保存中…" : "保存全局设置"}
          </button>
        </div>
      </form>
    </section>
  );
}
