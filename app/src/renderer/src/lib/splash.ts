/** 启动动画的时间轴（毫秒）与是否播放的判定。点阵 → 线稿页 → S 线 → 成品页线稿变成品 → 字样 → 淡出，总长 ≤ 1.9s。 */
export const SPLASH = {
  total: 1850,
  /** 全窗点阵：画布底纹淡入 */
  dots: { start: 0, dur: 300 },
  /** 线稿页（左下）：逐条描出（共 7 条，每条错开 step），保持线稿 */
  draft: { start: 250, dur: 200, step: 30, count: 7 },
  /** S 形连线：从左下连接点画到右上，终点连接点在线到时弹出 */
  link: { start: 600, dur: 400, dotDur: 100 },
  /** 成品页（右上）：线稿逐条描出（共 7 条，每条错开 step），再填色，线稿同时淡出 */
  doneDraw: { start: 950, dur: 150, step: 25, count: 7 },
  doneFill: { start: 1150, dur: 250 },
  word: { start: 1350, dur: 200 },
  out: { start: 1550, dur: 300 },
  /** 减弱动效：只显示成品图标这么久，再淡出 */
  reducedHold: 300,
  reducedOut: 150,
} as const;

export type SplashMode = {
  /** 画面停在第几毫秒（仅截图用）；null = 正常播放 */
  frozenAt: number | null;
  reduced: boolean;
};

/**
 * 要不要播：只有主进程标了 splash=1 的第一个窗口会播；截图模式默认不播，
 * 只有带 splashAt=<毫秒> 时才冻结在那一帧给截图用。
 */
export function parseSplash(params: URLSearchParams, reducedMotion: boolean): SplashMode | null {
  const shot = params.get('shot') === '1';
  if (shot) {
    const at = Number(params.get('splashAt'));
    return params.has('splashAt') && Number.isFinite(at) ? { frozenAt: at, reduced: false } : null;
  }
  if (params.get('splash') !== '1') return null;
  return { frozenAt: null, reduced: reducedMotion };
}

/** 整个动画层存在多久（毫秒），到点从界面上移除。 */
export function splashLifetime(reduced: boolean): number {
  return reduced ? SPLASH.reducedHold + SPLASH.reducedOut : SPLASH.total;
}
