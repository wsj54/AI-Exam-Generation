/** PG-003 出卷对话页（全屏独立页）。对话定参、框架确认与生成进度由 AI-303 实现。 */
export default function GenerationPage() {
  return (
    <section className="page">
      <header className="page__header">
        <h2>新建出卷</h2>
      </header>
      <p className="page__hint">
        对话定参 → 框架确认 → 分段出题 → 自动核验 → 保存，由 AI-303 实现。
      </p>
    </section>
  );
}
