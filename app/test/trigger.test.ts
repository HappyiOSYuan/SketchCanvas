import { describe, expect, it } from 'vitest';
import { formatTrigger, parseTrigger } from '../src/renderer/src/lib/trigger';

describe('formatTrigger', () => {
  it('每个选项', () => {
    expect(formatTrigger('button', '继续选择')).toBe('「继续选择」');
    expect(formatTrigger('navbar', '确定')).toBe('导航栏「确定」');
    expect(formatTrigger('row', '')).toBe('行点击');
    expect(formatTrigger('row', '叶子类别')).toBe('点叶子类别');
    expect(formatTrigger('row', '', 'arrow')).toBe('行箭头');
    expect(formatTrigger('row', '叶子类别', 'arrow')).toBe('行箭头');
    expect(formatTrigger('blur', '数量')).toBe('数量失焦');
    expect(formatTrigger('back', '')).toBe('返回');
    expect(formatTrigger('custom', '任意 文本')).toBe('任意 文本');
  });
  it('必填名称为空 → 空串', () => {
    expect(formatTrigger('button', ' ')).toBe('');
    expect(formatTrigger('navbar', '')).toBe('');
    expect(formatTrigger('blur', '')).toBe('');
  });
});

describe('parseTrigger（便签 spec 里的 trigger）', () => {
  const known: [string, string, string][] = [
    ['导航栏「确定」', 'navbar', '确定'],
    ['导航栏「提交」', 'navbar', '提交'],
    ['导航栏「下一步」', 'navbar', '下一步'],
    ['「在全部材料中直接选择」', 'button', '在全部材料中直接选择'],
    ['「继续选择」', 'button', '继续选择'],
    ['点叶子类别', 'row', '叶子类别'],
    ['行箭头', 'row', ''],
    ['数量失焦', 'blur', '数量'],
    ['返回', 'back', ''],
    ['行点击', 'row', ''],
  ];
  for (const [s, kind, name] of known) {
    it(`${s} → ${kind}`, () => {
      const p = parseTrigger(s);
      expect(p).toEqual({ kind, name, ...(s === '行箭头' ? { rowPart: 'arrow' } : {}) });
      expect(formatTrigger(p.kind, p.name, p.rowPart)).toBe(s);
    });
  }
  for (const s of ['失焦或「确定」', '选项 1 +「确定」', '选项 2 +「确定」', '选项 2/3 +「确定」', '导航栏「确定」或行箭头', '导航栏「下一步」或行箭头', '工作台菜单「便签」', '点击规则行', '失焦']) {
    it(`${s} → 自定义且原文不变`, () => {
      expect(parseTrigger(s)).toEqual({ kind: 'custom', name: s });
    });
  }
  it('整行 ↔ 箭头切换', () => {
    const whole = parseTrigger('点叶子类别');
    expect(whole.rowPart ?? 'whole').toBe('whole');
    expect(formatTrigger('row', whole.name, 'arrow')).toBe('行箭头');
    expect(parseTrigger('行箭头')).toEqual({ kind: 'row', rowPart: 'arrow', name: '' });
    expect(formatTrigger('row', whole.name, 'whole')).toBe('点叶子类别');
    expect(formatTrigger('row', '', 'whole')).toBe('行点击');
  });
  it('空串 → 默认点击按钮', () => {
    expect(parseTrigger('')).toEqual({ kind: 'button', name: '' });
  });
});
