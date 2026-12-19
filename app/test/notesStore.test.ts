/// <reference path="../src/preload/index.d.ts" />
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

const OCR: Record<string, { text: string; x: number; top: number; h: number }[] | null> = {};
const writes: string[] = [];
let calls = 0;

type Store = typeof import('../src/renderer/src/store');
let S: Store;

const BASE = `version: 1
module:
  name: 演示
  repo: ~/x
  dir: Modules/Demo
  prefix: Demo
screens: []
`;
const png = (tag: string) => new Uint8Array([tag.charCodeAt(0)]);
const line = (text: string, top: number) => ({ text, x: 0.1, top, h: 0.03 });

beforeAll(async () => {
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', {
    sa: {
      writeDraft: async (_d: string, rel: string) => { writes.push(rel); return true; },
      ocrLines: async (b: Uint8Array) => OCR[String.fromCharCode(b[0])] ?? null,
      ocrLinesOfDraft: async (_d: string, rel: string) => OCR[rel] ?? null,
      ocrNavTitle: async () => null,
      checkText: async () => null,
    },
  });
  S = await import('../src/renderer/src/store');
});

function load(text: string) {
  S.store.pkg = { dir: '/pkg', readOnly: false } as never;
  S.store.specText = text;
  S.store.spec = parse(text);
  S.store.dirty = false;
  S.store.toast = null;
  writes.length = 0;
}
const notes = () => (parse(S.store.specText).module.notes ?? []) as Record<string, unknown>[];
const screensOf = () => (parse(S.store.specText).screens ?? []) as Record<string, unknown>[];

const part = (kind: 'page' | 'note', x: number, y: number, tag: string, attachTo: number | null = null) => ({ kind, x, y, w: 100, h: 100, attachTo, png: png(tag) });

describe('拆图确认：说明框识别成条目', () => {
  it('挂页面的写 screens + attachments；没挂的也进 notes（不再跳过）；识别失败是空文字条目', async () => {
    load(BASE);
    OCR.a = [line('29.6 在B12点击过"归档"的数据', 0.1), line('1） 归档数需纳入', 0.2), line('2） 括号内红色字', 0.3)];
    OCR.b = [line('30.1 本次归档范围', 0.1)];
    OCR.c = null;
    const ids = await S.createPagesFromSheet({
      overview: null, center: { x: 0, y: 0 },
      parts: [part('page', 0, 0, 'p'), part('note', 200, 0, 'a', 0), part('note', 200, 200, 'b'), part('note', 200, 400, 'c', 0)],
    });
    expect(ids).toHaveLength(1);
    const ns = notes();
    expect(ns.map((n) => n.id)).toEqual(['29.6', '30.1', 'N1']);
    expect(ns[0]).toMatchObject({ ocr: true, screens: [ids![0]] });
    expect(String(ns[0].text).split('\n')).toHaveLength(3);
    expect('screens' in ns[1]).toBe(false);
    expect(ns[1].image).toMatch(/^drafts\/notes\/.*-2\.png$/);
    expect(ns[2]).toMatchObject({ text: '', ocr: true, screens: [ids![0]] });
    expect(screensOf()[0].attachments).toHaveLength(2);
    expect(S.store.toast).toBe('有 1 段说明还没挂页面，在「说明」里指定');
  });

  it('编辑说明文字：多行保存不丢、ocr 被删；确认无误只去掉 ocr', async () => {
    load(BASE);
    OCR.a = [line('29.6 在B12点击过"归档"的数据', 0.1), line('1） 归档数需纳入', 0.2)];
    await S.createPagesFromSheet({ overview: null, center: { x: 0, y: 0 }, parts: [part('page', 0, 0, 'p'), part('note', 200, 0, 'a', 0)] });
    expect(notes()[0].ocr).toBe(true);
    const longText = '29.6 在B12点击过"归档"的数据，需要改得更长一些\n1） 归档数需纳入\n2） 新增一段';
    S.editNoteText(0, longText);
    expect(notes()[0].text).toBe(longText);
    expect('ocr' in notes()[0]).toBe(false);
    // 一次撤销回到识别原样
    S.editNoteText(0, `${longText}。`);
    await S.undo();
    expect(notes()[0].text).toBe('29.6 在B12点击过"归档"的数据\n1） 归档数需纳入');
    expect(notes()[0].ocr).toBe(true);
    S.confirmNote(0);
    expect('ocr' in notes()[0]).toBe(false);
    expect(notes()[0].text).toBe('29.6 在B12点击过"归档"的数据\n1） 归档数需纳入');
  });

  it('旧包迁移：识别附图成条目，一次提交；再点没有新增', async () => {
    load(`${BASE.replace('screens: []', `screens:
  - id: Detail
    kind: swiftui
    draft: drafts/Detail.png
    attachments: [drafts/notes/x-1.png, drafts/notes/x-2.png]
    apis: none
  - id: List
    kind: swiftui
    draft: drafts/List.png
    attachments: [drafts/notes/x-1.png]
    apis: none`)}`);
    OCR['drafts/notes/x-1.png'] = [line('30.1 本次归档范围', 0.1), line('30.2 依创建时间排序', 0.4)];
    OCR['drafts/notes/x-2.png'] = null;
    expect(await S.recognizeAttachments()).toBe(3);
    const ns = notes();
    expect(ns.map((n) => n.id)).toEqual(['30.1', '30.2', 'N1']);
    expect(ns[0].screens).toEqual(['Detail', 'List']);
    expect(ns[2]).toMatchObject({ text: '', screens: ['Detail'] });
    expect(await S.recognizeAttachments()).toBe(0);
    await S.undo();
    expect(notes()).toHaveLength(0);
  });

  it('改条目编号要唯一；字段上的标记同步', () => {
    load(`version: 1
module:
  name: 演示
  repo: ~/x
  dir: Modules/Demo
  prefix: Demo
  notes:
    - { id: "30.1", text: a }
    - { id: "30.2", text: b }
screens: []
links: []
`);
    expect(S.renameNote(0, '30.2')).toMatch(/已经有编号/);
    expect(S.renameNote(0, '  ')).toBe('编号不能为空');
    expect(S.renameNote(0, '31.1')).toBeNull();
    expect(notes()[0].id).toBe('31.1');
  });
});
