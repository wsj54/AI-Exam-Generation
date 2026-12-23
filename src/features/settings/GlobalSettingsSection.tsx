import { useEffect, useState } from "react";
import ErrorNotice from "@/shared/components/ErrorNotice";
import Icon from "@/shared/components/Icon";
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

  async function save(nextImage: string, nextListen: string) {
    setSubmitError(null);
    const next = {
      image_max_width: Number(nextImage),
      listen_default_plays: Number(nextListen),
    };
    const formErrors = validateAppSettings(next);
    setErrors(formErrors);
    if (formErrors.length > 0) {
      return;
    }
    if (
      next.image_max_width === appSettings.image_max_width &&
      next.listen_default_plays === appSettings.listen_default_plays
    ) {
      return;
    }

    setSaving(true);
    try {
      await saveAppSettings(next);
      onNotice("已保存");
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="section-title reveal" style={{ animationDelay: "120ms" }}>
        通用设置
      </div>

      {errors.length > 0 && (
        <div className="missing-tip" role="alert">
          <Icon name="alert" />
          <span>{errors.join("；")}</span>
        </div>
      )}
      {submitError !== null && <ErrorNotice error={submitError} />}

      <div className="card reveal" style={{ animationDelay: "160ms" }}>
        <div className="set-row">
          <div className="st-name">
            <b>图片显示最大宽度</b>
            <i>
              默认 800 像素，高度等比缩放（BR-013，{IMAGE_WIDTH_RANGE.min}～
              {IMAGE_WIDTH_RANGE.max}）
            </i>
          </div>
          <input
            className="input"
            type="number"
            min={IMAGE_WIDTH_RANGE.min}
            max={IMAGE_WIDTH_RANGE.max}
            step={50}
            value={imageWidth}
            disabled={saving}
            onChange={(e) => setImageWidth(e.target.value)}
            onBlur={() => void save(imageWidth, listenPlays)}
          />
        </div>
        <div className="set-row">
          <div className="st-name">
            <b>听力默认播放次数</b>
            <i>
              出卷时将按此默认值与你确认（BR-012，{LISTEN_PLAYS_RANGE.min}～
              {LISTEN_PLAYS_RANGE.max} 次）
            </i>
          </div>
          <input
            className="input"
            type="number"
            min={LISTEN_PLAYS_RANGE.min}
            max={LISTEN_PLAYS_RANGE.max}
            step={1}
            value={listenPlays}
            disabled={saving}
            onChange={(e) => setListenPlays(e.target.value)}
            onBlur={() => void save(imageWidth, listenPlays)}
          />
        </div>
      </div>

      <div
        className="card card-pad reveal"
        style={{ animationDelay: "200ms", marginTop: 16 }}
      >
        <div className="page-sub">
          <Icon name="key" /> API Key 加密存储于本机（Windows 凭据管理器），界面仅显示掩码。
        </div>
      </div>
    </>
  );
}
