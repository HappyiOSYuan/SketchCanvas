/** 应用更新：主进程（main/updater.ts）和界面（renderer 的 lib/updater.ts）共用的类型。 */

export type UpdateErrorKind = 'network' | 'verify' | 'location' | 'nopackage' | 'other';

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'downloading'; version: string; percent: number; bytes: number; total: number }
  | { kind: 'ready'; version: string }
  | {
      kind: 'error';
      errorKind: UpdateErrorKind;
      /** 按当前界面语言给出 */
      message: string;
      version?: string;
      /** 为什么替换不了自己（errorKind "location"）。mac：在磁盘映像里 / 文件夹不能写；Windows：不是安装包装的 / 安装目录不能写 */
      reason?: 'dmg' | 'dir' | 'win-setup' | 'win-dir';
      path?: string;
      /** 下载失败时已经下了多少 */
      bytes?: number;
      phase: 'check' | 'download';
    }
  | { kind: 'up-to-date'; checkedAt: number };

export interface UpdatePrefs {
  /** 启动时和之后每 6 小时查一次 */
  autoCheck: boolean;
  /** 发现新版本后在后台下载 */
  autoDownload: boolean;
  /** 下载好的版本在退出应用时装上 */
  installOnQuit: boolean;
  /** 用户选了不再提醒的版本 */
  skippedVersion: string;
}

export const DEFAULT_UPDATE_PREFS: UpdatePrefs = { autoCheck: true, autoDownload: true, installOnQuit: true, skippedVersion: '' };

/** 正在提供的版本：更新说明面板显示的内容 */
export interface UpdateRelease {
  version: string;
  /** 发布页正文（Markdown 原文） */
  notes: string;
  /** 发布时间（ISO），不知道时为 "" */
  date: string;
  /** 更新包字节数；没有更新包时为 0 */
  size: number;
}

export interface UpdateSnapshot {
  state: UpdateState;
  prefs: UpdatePrefs;
  /** 正在运行的版本 */
  current: string;
  /** 开发模式和截图模式为 false：不检查、不联网 */
  enabled: boolean;
  release: UpdateRelease | null;
  /** 上次检查成功的时间（ms），没有过为 0 */
  lastCheckedAt: number;
}

export type UpdateInstallResult = { ok: true } | { ok: false; message: string };

export interface UpdateApi {
  getState(): Promise<UpdateSnapshot>;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): Promise<UpdateInstallResult>;
  skip(version: string): Promise<void>;
  /** 一切失败的退路：在浏览器里打开 GitHub 发布页 */
  openRelease(): Promise<void>;
  setPrefs(patch: Partial<UpdatePrefs>): Promise<UpdatePrefs>;
  onState(cb: (s: UpdateSnapshot) => void): () => void;
}
