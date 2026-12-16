import AppShell from "./AppShell";

/** 应用根组件：只负责挂载外壳，页面与状态由 features 与 stores 提供。 */
export default function App() {
  return <AppShell />;
}
