import { create } from "zustand";

/** 页面路由（IA-002～IA-007）。桌面应用不需要 URL，路由即应用内状态。 */
export type Route =
  | { name: "paperLibrary" }
  | { name: "paperDetail"; paperId: string }
  | { name: "generation" }
  | { name: "exam"; paperId: string }
  | { name: "grading"; examId: string }
  | { name: "settings" };

/** 沉浸式页面：隐藏左侧导航（作答页全屏专注、出卷对话页独立成页）。 */
export function isImmersive(route: Route): boolean {
  return route.name === "exam" || route.name === "generation";
}

interface NavState {
  route: Route;
  /** 历史栈，用于返回（出卷页、作答页需要） */
  history: Route[];
  drawerOpen: boolean;
  navigate: (route: Route) => void;
  back: () => void;
  setDrawerOpen: (open: boolean) => void;
  toggleDrawer: () => void;
}

const initialRoute: Route = { name: "paperLibrary" };

export const useNavStore = create<NavState>((set, get) => ({
  route: initialRoute,
  history: [],
  drawerOpen: false,

  navigate: (route) =>
    set((state) => ({ route, history: [...state.history, state.route] })),

  back: () =>
    set((state) => {
      const previous = state.history[state.history.length - 1];
      if (!previous) {
        return state;
      }
      return { route: previous, history: state.history.slice(0, -1) };
    }),

  setDrawerOpen: (open) => set({ drawerOpen: open }),

  toggleDrawer: () => set({ drawerOpen: !get().drawerOpen }),
}));

/** 测试与页面卸载时恢复初始状态。 */
export function resetNavStore(): void {
  useNavStore.setState({ route: initialRoute, history: [], drawerOpen: false });
}
