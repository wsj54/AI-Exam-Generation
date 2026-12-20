import { useEffect } from "react";
import ChatDrawer from "@/features/chat/ChatDrawer";
import ExamPage from "@/features/exam/ExamPage";
import GenerationPage from "@/features/generation/GenerationPage";
import GradingPage from "@/features/grading/GradingPage";
import PaperDetailPage from "@/features/paper/PaperDetailPage";
import PaperLibraryPage from "@/features/paper/PaperLibraryPage";
import SettingsPage from "@/features/settings/SettingsPage";
import { useOnlineStatus } from "@/shared/hooks/useOnlineStatus";
import { useChatStore } from "@/stores/chat";
import { isImmersive, useNavStore, type Route } from "@/stores/nav";

function renderPage(route: Route) {
  switch (route.name) {
    case "paperLibrary":
      return <PaperLibraryPage />;
    case "paperDetail":
      return <PaperDetailPage paperId={route.paperId} />;
    case "generation":
      return <GenerationPage />;
    case "exam":
      return <ExamPage paperId={route.paperId} />;
    case "grading":
      return <GradingPage examId={route.examId} />;
    case "settings":
      return <SettingsPage />;
  }
}

/**
 * 应用外壳（IA-001）：左侧固定导航 + 右侧内容区 + 全局 AI 对话抽屉。
 * 作答页与出卷对话页为沉浸式视图，隐藏左侧导航并提供返回。
 */
export default function AppShell() {
  const route = useNavStore((state) => state.route);
  const navigate = useNavStore((state) => state.navigate);
  const back = useNavStore((state) => state.back);
  const drawerOpen = useNavStore((state) => state.drawerOpen);
  const setDrawerOpen = useNavStore((state) => state.setDrawerOpen);
  const toggleDrawer = useNavStore((state) => state.toggleDrawer);
  const setActivePaperId = useChatStore((state) => state.setActivePaperId);
  const online = useOnlineStatus();

  // 对话按当前试卷归集（FR-030）：详情页/作答页直接取自路由，答卷详情页由页面自行设置
  useEffect(() => {
    if (route.name === "paperDetail" || route.name === "exam") {
      setActivePaperId(route.paperId);
    } else if (route.name !== "grading") {
      setActivePaperId(null);
    }
  }, [route, setActivePaperId]);

  const immersive = isImmersive(route);

  return (
    <div className={immersive ? "shell shell--immersive" : "shell"}>
      {!immersive && (
        <aside className="shell__nav">
          <div className="shell__brand">AI 试卷生成</div>

          <nav className="shell__menu">
            <button
              type="button"
              className={route.name === "paperLibrary" ? "is-active" : undefined}
              onClick={() => navigate({ name: "paperLibrary" })}
            >
              试卷库
            </button>
            <button
              type="button"
              className={route.name === "settings" ? "is-active" : undefined}
              onClick={() => navigate({ name: "settings" })}
            >
              设置
            </button>
          </nav>

          <button
            type="button"
            className="shell__new"
            onClick={() => navigate({ name: "generation" })}
          >
            新建出卷
          </button>
        </aside>
      )}

      <main className="shell__content">
        {immersive && (
          <div className="shell__backbar">
            <button type="button" onClick={back}>
              返回
            </button>
          </div>
        )}
        {renderPage(route)}
      </main>

      {!drawerOpen && !immersive && (
        <button
          type="button"
          className="shell__ai"
          onClick={toggleDrawer}
          disabled={!online}
          title={!online ? "网络不可用，AI 暂不可用" : undefined}
        >
          AI 对话
        </button>
      )}

      <ChatDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </div>
  );
}
