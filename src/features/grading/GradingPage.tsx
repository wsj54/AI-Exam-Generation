interface Props {
  examId: string;
}

/** PG-005 答卷详情。判分结果、待判分重试、改分改题由 AI-503 实现。 */
export default function GradingPage({ examId }: Props) {
  return (
    <section className="page">
      <header className="page__header">
        <h2>答卷详情</h2>
        <span className="page__meta">答卷：{examId}</span>
      </header>
      <p className="page__hint">
        总分、每题得分、标准答案与判分理由、改分改题由 AI-503 实现。
      </p>
    </section>
  );
}
