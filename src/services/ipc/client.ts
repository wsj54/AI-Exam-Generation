import { invoke } from "@tauri-apps/api/core";
import { toIpcError } from "./errors";

/**
 * 调用后端命令，失败统一抛出 IpcError。
 *
 * 唯一的前端调用入口（R-01）：页面与 store 不得直接使用 `@tauri-apps/api` 的 invoke。
 */
export async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    throw toIpcError(raw);
  }
}
