import IpcSelfCheck from "./IpcSelfCheck";

/**
 * 应用根组件。
 *
 * 当前仅为工程骨架占位：应用外壳（左侧导航 + 内容区 + AI 对话抽屉挂载点）
 * 由 INFRA-006 实现，各页面由对应板块的 feature 实现。
 */
export default function App() {
  return (
    <main className="app-placeholder">
      <h1>AI 试卷生成</h1>
      <p>工程骨架已就绪，界面按开发计划逐步实现。</p>
      <IpcSelfCheck />
    </main>
  );
}
