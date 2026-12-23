import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { CJK, scan } from '../scripts/i18n-scan.mjs';
import { readSettings, writeSettings } from '../src/main/settings';
import { setLocale, t } from '../src/main/i18n';
import { resolveLocale, tShared, translate } from '../src/shared/i18n';
import canvas from '../src/shared/i18n/en/canvas';
import common from '../src/shared/i18n/en/common';
import findings from '../src/shared/i18n/en/findings';
import main from '../src/shared/i18n/en/main';
import start from '../src/shared/i18n/en/start';
import update from '../src/shared/i18n/en/update';

const tables: Record<string, Record<string, string>> = { common, main, update, canvas, start, findings };
const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
const bare = (key: string) => key.replace(/\|[^|{}]+$/, '');

describe('translate', () => {
  it('插值：同一占位符可出现多次，没给的原样保留，参数里的花括号不再展开', () => {
    expect(translate('zh', '已选 {n} 个接口', { n: 3 })).toBe('已选 3 个接口');
    expect(translate('zh', '{a}、{a}、{b}', { a: '{b}' })).toBe('{b}、{b}、{b}');
  });
  it('上下文后缀不显示', () => {
    expect(translate('zh', '打开|菜单')).toBe('打开');
    expect(translate('en', '就绪待办|菜单')).toBe('To-do');
    expect(translate('en', '没有译文|菜单')).toBe('没有译文');
  });
  it('缺译回退中文原文', () => {
    expect(translate('en', '这句没有译文 {n}', { n: 1 })).toBe('这句没有译文 1');
  });
  it('主进程与共享代码的 t 跟着主进程语言', () => {
    expect(t('取消')).toBe('取消');
    setLocale('en');
    expect(t('取消')).toBe('Cancel');
    expect(tShared('取消')).toBe('Cancel');
  });
  afterEach(() => setLocale('zh'));
});

describe('resolveLocale', () => {
  it('system 看首选语言，指定值直接用', () => {
    expect(resolveLocale('system', ['zh-Hans-CN', 'en-US'])).toBe('zh');
    expect(resolveLocale('system', ['zh-TW'])).toBe('zh');
    expect(resolveLocale('system', ['en-US', 'zh-CN'])).toBe('en');
    expect(resolveLocale('system', ['ja-JP'])).toBe('en');
    expect(resolveLocale('system', [])).toBe('en');
    expect(resolveLocale('zh', ['en-US'])).toBe('zh');
    expect(resolveLocale('en', ['zh-CN'])).toBe('en');
  });
});

describe('设置文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sa-i18n-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it('没有 / 读坏了当空；写回保留不认识的键', () => {
    const file = join(dir, 'sub', 'settings.json');
    expect(readSettings(file)).toEqual({});
    writeSettings(file, { lang: 'en' });
    expect(readSettings(file)).toEqual({ lang: 'en' });
    writeFileSync(file, '{"lang":"en","other":{"a":1}}');
    writeSettings(file, { lang: 'zh' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ lang: 'zh', other: { a: 1 } });
    writeFileSync(file, '{坏了');
    expect(readSettings(file)).toEqual({});
    writeSettings(file, { lang: 'system' });
    expect(readSettings(file)).toEqual({ lang: 'system' });
    writeFileSync(file, '[1]');
    expect(readSettings(file)).toEqual({});
  });
});

describe('译表', () => {
  const entries = Object.entries(tables).flatMap(([file, tb]) => Object.entries(tb).map(([key, value]) => ({ file, key, value })));
  it('译文的占位符和 key 一致', () => {
    expect(entries.filter((e) => holes(bare(e.key)).join() !== holes(e.value).join())).toEqual([]);
  });
  it('同一个 key 在不同文件里没有不同译文', () => {
    const seen = new Map<string, string>();
    const clash = entries.filter((e) => {
      const prev = seen.get(e.key);
      seen.set(e.key, e.value);
      return prev !== undefined && prev !== e.value;
    });
    expect(clash).toEqual([]);
  });
  it('译文不含中文', () => {
    expect(entries.filter((e) => CJK.test(e.value))).toEqual([]);
  });
  it('app/src 里所有 t(字面量) 都有英文译文', () => {
    const all = new Set(entries.map((e) => e.key));
    const { keys } = scan(['src']);
    expect(keys.length).toBeGreaterThan(0);
    const missing = keys.filter((k) => !k.file.startsWith('src/shared/i18n/') && CJK.test(k.text) && !all.has(k.text));
    expect(missing.map((k) => `${k.file}:${k.line} ${k.text}`)).toEqual([]);
  });
});
