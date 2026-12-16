import { useNavStore } from "@/stores/nav";

interface Props {
  paperId: string;
}

/** PG-002 试卷详情。元信息、题目预览（不含答案）、作答与答卷入口由 TASK-202 实现。 */
export default function PaperDetailPage({ paperId }: Props) {
  const navigate = useNavStore((state) => state.navigate);

  return (
    <section className="page">
      <header className="page__header">
        <h2>试卷详情</h2>
      </header>
      <p className="page__hint">当前试卷：{paperId}（骨架占位，数据由 TASK-202 接入）</p>
      <div className="page__actions">
        <button type="button" onClick={() => navigate({ name: "exam", paperId })}>
          开始作答
        </button>
        <button type="button" onClick={() => navigate({ name: "grading", examId: "demo-exam" })}>
          查看答卷（骨架跳转）
        </button>
      </div>
    </section>
  );
}
