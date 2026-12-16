import DevSelfCheck from "./DevSelfCheck";

/** PG-006 设置。模型配置、用途绑定与全局设置由 AI-103 实现；当前保留开发自检入口。 */
export default function SettingsPage() {
  return (
    <section className="page">
      <header className="page__header">
        <h2>设置</h2>
      </header>
      <p className="page__hint">
        模型配置（三用途绑定）、图片显示上限与听力默认次数由 AI-103 实现。
      </p>
      <DevSelfCheck />
    </section>
  );
}
