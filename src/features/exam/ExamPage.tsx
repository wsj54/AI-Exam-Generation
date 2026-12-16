interface Props {
  paperId: string;
}

/** PG-004 作答页（全屏专注视图）。计时、草稿、听力与交卷由 TASK-402 实现。 */
export default function ExamPage({ paperId }: Props) {
  return (
    <section className="page page--focus">
      <header className="page__header">
        <h2>作答</h2>
        <span className="page__meta">试卷：{paperId}</span>
      </header>
      <p className="page__hint">
        计时、草稿自动保存、图片与听力题、护栏提示与交卷由 TASK-402 实现。
      </p>
    </section>
  );
}
