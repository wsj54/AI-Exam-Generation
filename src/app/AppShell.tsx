import { useEffect } from "react";
import ChatDrawer from "@/features/chat/ChatDrawer";
import ExamPage from "@/features/exam/ExamPage";
import GenerationPage from "@/features/generation/GenerationPage";
import GradingPage from "@/features/grading/GradingPage";
import PaperDetailPage from "@/features/paper/PaperDetailPage";
import PaperLibraryPage from "@/features/paper/PaperLibraryPage";
import SettingsPage from "@/features/settings/SettingsPage";
import Icon from "@/shared/components/Icon";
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
 * 应用外壳（与 prototype 完全一致）：
 * 左侧固定导航（品牌「AI 试卷工坊 / 个人自测工具」+ 新建出卷 + 试卷库/设置）
 * + 右侧内容区 + 右下角 AI 助手按钮与对话抽屉；
 * 作答页与出卷对话页为沉浸式视图，隐藏左侧导航。
 */
export default function AppShell() {
  const route = useNavStore((state) => state.route);
  const navigate = useNavStore((state) => state.navigate);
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
    <div className={immersive ? "app-immersive" : undefined}>
      {!immersive && (
        <aside className="app-nav">
          <div className="nav-brand">
            <Icon name="library" className="ic ic-lg" />
            <div>
              <b>AI 试卷工坊</b>
              <i>个人自测工具</i>
            </div>
          </div>

          <button
            type="button"
            className="nav-cta"
            onClick={() => navigate({ name: "generation" })}
            disabled={!online}
            title={!online ? "网络不可用，出卷需联网" : undefined}
          >
            <Icon name="plus" />
            新建出卷
          </button>

          <nav className="nav-links">
            <button
              type="button"
              className={route.name === "paperLibrary" ? "active" : undefined}
              onClick={() => navigate({ name: "paperLibrary" })}
            >
              <Icon name="library" />
              试卷库
            </button>
            <button
              type="button"
              className={route.name === "settings" ? "active" : undefined}
              onClick={() => navigate({ name: "settings" })}
            >
              <Icon name="settings" />
              设置
            </button>
          </nav>

          <div className="nav-foot">v{__APP_VERSION__} · 本地数据</div>
        </aside>
      )}

      <main className="app-content">{renderPage(route)}</main>

      {!drawerOpen && !immersive && (
        <button
          type="button"
          className="ai-fab"
          onClick={toggleDrawer}
          disabled={!online}
          aria-label="AI 对话"
          title={!online ? "网络不可用，AI 暂不可用" : undefined}
        >
          <Icon name="sparkles" />
        </button>
      )}

      <ChatDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </div>
  );
}
