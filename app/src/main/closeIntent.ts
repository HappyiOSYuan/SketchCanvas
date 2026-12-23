/**
 * 窗口因为有未保存改动拒绝关闭时用户原本想干什么，以及下载好的更新什么时候可以装。
 * 不引 electron：单元测试直接跑。
 */
export type CloseStep = 'quit' | 'close';

export class CloseIntent {
  private quit = false;

  /** `before-quit`：Cmd+Q、菜单、「重启并更新」 */
  quitRequested(): void {
    this.quit = true;
  }

  /**
   * 用户对「要保存吗」有了结果。proceed：已保存或选了不保存。
   * 返回接下来要做的事；null = 留下（取消或保存失败），之前的退出请求作废。
   */
  answer(proceed: boolean): CloseStep | null {
    if (!proceed) {
      this.quit = false;
      return null;
    }
    return this.quit ? 'quit' : 'close';
  }
}

/**
 * 在 `will-quit` 时问（窗口已全部关掉，退出不会再被拦下），此前不能启动安装。
 * "relaunch"：用户点了「重启并更新」；"quiet"：退出时顺带装上，不重新打开。
 */
export function installAtQuit(s: { requested: boolean; started: boolean; ready: boolean; onQuit: boolean }): 'relaunch' | 'quiet' | null {
  if (s.started || !s.ready) return null;
  if (s.requested) return 'relaunch';
  return s.onQuit ? 'quiet' : null;
}
