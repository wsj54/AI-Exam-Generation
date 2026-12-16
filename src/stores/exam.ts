import { create } from "zustand";
import type { ExamSession, PaperDetail } from "@/types/ipc";

interface ExamState {
  session: ExamSession | null;
  paper: PaperDetail | null;
  /** 图片显示上限（BR-013），来自全局设置 */
  imageMaxWidth: number;
  /** 听力默认播放次数（BR-012），来自全局设置 */
  defaultListenPlays: number;
  setSession: (session: ExamSession | null) => void;
  setPaper: (paper: PaperDetail | null) => void;
  setImageMaxWidth: (width: number) => void;
  setDefaultListenPlays: (plays: number) => void;
  reset: () => void;
}

/** 作答页状态切片（DEC-009）：保存当前会话、试卷与展示设置。 */
export const useExamStore = create<ExamState>((set) => ({
  session: null,
  paper: null,
  imageMaxWidth: 800,
  defaultListenPlays: 2,
  setSession: (session) => set({ session }),
  setPaper: (paper) => set({ paper }),
  setImageMaxWidth: (imageMaxWidth) => set({ imageMaxWidth }),
  setDefaultListenPlays: (defaultListenPlays) => set({ defaultListenPlays }),
  reset: () =>
    set({
      session: null,
      paper: null,
      imageMaxWidth: 800,
      defaultListenPlays: 2,
    }),
}));
