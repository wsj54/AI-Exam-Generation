import { create } from "zustand";

interface ChatState {
  /** 当前对话归集的试卷 id（由当前页面注入，IA-008 / FR-030） */
  activePaperId: string | null;
  setActivePaperId: (paperId: string | null) => void;
}

/** 对话上下文切片：记录当前查看的试卷，抽屉按此归集对话。 */
export const useChatStore = create<ChatState>((set) => ({
  activePaperId: null,
  setActivePaperId: (activePaperId) => set({ activePaperId }),
}));
