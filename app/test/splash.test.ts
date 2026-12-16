import { describe, expect, it } from 'vitest';
import { SPLASH, parseSplash, splashLifetime } from '../src/renderer/src/lib/splash';

const q = (s: string) => new URLSearchParams(s);

describe('启动动画', () => {
  it('总长不超过 1.9s，各阶段按先后排布（线稿 → 连线 → 成品）', () => {
    const S = SPLASH;
    expect(S.total).toBeLessThanOrEqual(1900);
    const draftEnd = S.draft.start + (S.draft.count - 1) * S.draft.step + S.draft.dur;
    const doneDrawEnd = S.doneDraw.start + (S.doneDraw.count - 1) * S.doneDraw.step + S.doneDraw.dur;
    expect(S.dots.start + S.dots.dur).toBeLessThanOrEqual(S.draft.start + 100);
    expect(draftEnd).toBeLessThanOrEqual(S.link.start + 100);
    expect(S.link.start).toBeGreaterThanOrEqual(S.draft.start);
    expect(S.link.start + S.link.dur).toBeLessThanOrEqual(S.doneDraw.start + 100);
    expect(S.doneFill.start).toBeLessThanOrEqual(doneDrawEnd);
    expect(doneDrawEnd).toBeLessThanOrEqual(S.doneFill.start + S.doneFill.dur);
    expect(S.doneFill.start + S.doneFill.dur).toBeLessThanOrEqual(S.out.start);
    expect(S.word.start + S.word.dur).toBeLessThanOrEqual(S.out.start);
    expect(S.out.start + S.out.dur).toBeLessThanOrEqual(S.total);
  });

  it('只有标了 splash=1 的窗口才播，重新载入（无参数）不播', () => {
    expect(parseSplash(q('splash=1'), false)).toEqual({ frozenAt: null, reduced: false });
    expect(parseSplash(q(''), false)).toBeNull();
    expect(parseSplash(q('open=/x'), false)).toBeNull();
  });

  it('减弱动效时标记 reduced，且时长很短', () => {
    expect(parseSplash(q('splash=1'), true)?.reduced).toBe(true);
    expect(splashLifetime(true)).toBeLessThan(splashLifetime(false));
  });

  it('截图模式默认不播，带 splashAt 才冻结在那一帧', () => {
    expect(parseSplash(q('shot=1&splash=1'), false)).toBeNull();
    expect(parseSplash(q('shot=1&splashAt=300'), false)).toEqual({ frozenAt: 300, reduced: false });
    expect(parseSplash(q('shot=1&splashAt=abc'), false)).toBeNull();
  });
});
