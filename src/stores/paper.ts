import { create } from "zustand";
import { call } from "@/services/ipc";
import type { OkResponse, PaperSummary } from "@/types/ipc";

interface PaperState {
  papers: PaperSummary[];
  loaded: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  rename: (paperId: string, name: string) => Promise<void>;
  remove: (paperId: string) => Promise<void>;
}

/** 试卷库状态切片（DEC-009）。过滤与分组为纯函数，见 features/paper/paperList.ts。 */
export const usePaperStore = create<PaperState>((set, get) => ({
  papers: [],
  loaded: false,
  loading: false,

  refresh: async () => {
    set({ loading: true });
    try {
      const papers = await call<PaperSummary[]>("paper_list");
      set({ papers, loaded: true });
    } finally {
      set({ loading: false });
    }
  },

  rename: async (paperId, name) => {
    await call<OkResponse>("paper_rename", { paper_id: paperId, name });
    await get().refresh();
  },

  remove: async (paperId) => {
    await call<OkResponse>("paper_delete", { paper_id: paperId });
    await get().refresh();
  },
}));

/** 测试与切换页面时恢复初始状态。 */
export function resetPaperStore(): void {
  usePaperStore.setState({ papers: [], loaded: false, loading: false });
}
