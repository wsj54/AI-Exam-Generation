import { useNavStore } from "@/stores/nav";

/** PG-001 试卷库（首页）。列表、分组与检索由 TASK-202 实现，当前为外壳骨架。 */
export default function PaperLibraryPage() {
  const navigate = useNavStore((state) => state.navigate);

  return (
    <section className="page">
      <header className="page__header">
        <h2>试卷库</h2>
        <button type="button" onClick={() => navigate({ name: "generation" })}>
          新建出卷
        </button>
      </header>
      <p className="page__hint">
        试卷列表、按学习阶段/科目分组与搜索由 TASK-202 实现。
      </p>
      <button
        type="button"
        onClick={() => navigate({ name: "paperDetail", paperId: "demo-paper" })}
      >
        打开示例试卷（骨架跳转）
      </button>
    </section>
  );
}
