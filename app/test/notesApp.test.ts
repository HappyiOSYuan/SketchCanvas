import { describe, expect, it, beforeEach } from 'vitest';
import { parse } from 'yaml';
import { saveSpec } from '../src/main/saveSpec';
import { checkSpec } from '../../spec-core/src/index';
import { addNotesPatches, entriesFromImage, firstLines, landedWhere, noteStats, notesForScreen, renameNoteMarkPatches, unrecognizedAttachments, analyze } from '../src/renderer/src/lib/notes';
import type { Spec } from '../src/shared/api';

const L = (text: string, top: number) => ({ text, x: 0.1, top, h: 0.03 });
const BASE = `version: 1
module:
  name: 演示
  repo: ~/x
  dir: Modules/Demo
  prefix: Demo
screens:
  - id: Detail
    code: A12
    kind: swiftui
    draft: drafts/Detail.png
    attachments: [drafts/notes/a-1.png, drafts/notes/a-2.png]
    apis: none
  - id: List
    kind: swiftui
    draft: drafts/List.png
    attachments: [drafts/notes/a-1.png]
    apis: none
`;
const spec = (t: string) => parse(t) as Spec;

describe('说明条目：识别结果 → 条目', () => {
  it('挂了页面：条目带 screens、ocr: true、image', () => {
    const r = entriesFromImage('drafts/notes/a-1.png', [L('29.6 在B12点击', 0.1), L('1） 内容', 0.2)], ['Detail'], []);
    expect(r).toEqual([{ id: '29.6', text: '29.6 在B12点击\n1） 内容', image: 'drafts/notes/a-1.png', ocr: true, screens: ['Detail'] }]);
  });
  it('没挂页面：不写 screens（检查会报 S21）', () => {
    const r = entriesFromImage('drafts/notes/a-1.png', [L('30.1 x', 0.1)], [], []);
    expect(r[0]).not.toHaveProperty('screens');
  });
  it('识别失败（null / 空）：一条空文字条目，id 避开已有的 N<k>', () => {
    expect(entriesFromImage('drafts/notes/a-1.png', null, ['Detail'], ['N1'])).toEqual([{ id: 'N2', text: '', image: 'drafts/notes/a-1.png', ocr: true, screens: ['Detail'] }]);
    expect(entriesFromImage('drafts/notes/a-1.png', [], [], [])[0].text).toBe('');
  });
});

describe('说明条目：写进 spec', () => {
  const noteText = '29.6 在B12点击过"归档"的数据\n1） 归档数需纳入\n2） 括号内红色字';
  it('多行 text 经 saveSpec 往返不丢；检查能读到', () => {
    const items = entriesFromImage('drafts/notes/a-1.png', [L('29.6 在B12点击过"归档"的数据', 0.1), L('1） 归档数需纳入', 0.2), L('2） 括号内红色字', 0.3)], ['Detail'], []);
    const out = saveSpec(BASE, addNotesPatches(spec(BASE), items));
    const back = spec(out);
    expect(back.module.notes![0].text).toBe(noteText);
    // 长文字（≥40 字、含换行）写进没有 notes 的包也要是合法 YAML
    expect(out).not.toMatch(/\n\n/);
    // 再改一次文字（带引号、冒号、换行）
    const out2 = saveSpec(out, [{ path: ['module', 'notes', 0, 'text'], value: '30.1 本次归档范围：a: b\n"x" # y\n  缩进' }]);
    expect(spec(out2).module.notes![0].text).toBe('30.1 本次归档范围：a: b\n"x" # y\n  缩进');
  });
  it('编辑文字后 ocr 键被删，其余不动', () => {
    const items = entriesFromImage('drafts/notes/a-1.png', [L('30.1 x', 0.1)], ['Detail'], []);
    const t1 = saveSpec(BASE, addNotesPatches(spec(BASE), items));
    expect(spec(t1).module.notes![0].ocr).toBe(true);
    const t2 = saveSpec(t1, [{ path: ['module', 'notes', 0, 'text'], value: '30.1 改过了' }, { op: 'delete', path: ['module', 'notes', 0, 'ocr'] }]);
    const n = spec(t2).module.notes![0];
    expect(n.text).toBe('30.1 改过了');
    expect('ocr' in n).toBe(false);
    expect(n.image).toBe('drafts/notes/a-1.png');
  });
  it('已有 notes 时往后追加', () => {
    const t1 = saveSpec(BASE, addNotesPatches(spec(BASE), [{ id: '1', text: 'a' }]));
    const t2 = saveSpec(t1, addNotesPatches(spec(t1), [{ id: '2', text: 'b' }, { id: '3', text: 'c' }]));
    expect(spec(t2).module.notes!.map((n) => n.id)).toEqual(['1', '2', '3']);
  });
});

describe('说明条目：迁移 / 统计 / 关联', () => {
  it('附图还没识别的计数：被条目 image 指向的不算；挂几页就列几页', () => {
    expect(unrecognizedAttachments(spec(BASE))).toEqual([
      { rel: 'drafts/notes/a-1.png', screens: ['Detail', 'List'] },
      { rel: 'drafts/notes/a-2.png', screens: ['Detail'] },
    ]);
    const done = saveSpec(BASE, addNotesPatches(spec(BASE), [{ id: '30.1', text: 'x', image: 'drafts/notes/a-1.png' }]));
    expect(unrecognizedAttachments(spec(done))).toEqual([{ rel: 'drafts/notes/a-2.png', screens: ['Detail'] }]);
  });
  it('统计：未挂 / 识别未确认 / 编号对不上；skip 的不计', () => {
    const t = saveSpec(BASE, addNotesPatches(spec(BASE), [
      { id: '29.6', text: '29.6 在B12点击，A12 展示', ocr: true, screens: ['List'] },
      { id: '30.1', text: '没挂的说明', ocr: true },
      { id: '30.2', text: '提到 D56', skip: { kind: 'background', reason: '背景' } },
    ]));
    expect(noteStats(analyze(spec(t)).notes)).toEqual({ total: 3, unattached: 1, unconfirmed: 2, unmatched: 1 });
    const r = checkSpec(spec(t), { fileExists: () => true }, { gate: 'design' });
    expect(r.some((f) => f.id === 'S21' && f.level === 'error' && /说明 30\.1 没挂/.test(f.message))).toBe(true);
  });
  it('页面详情的说明：显式 + 自动关联（A12 → Detail）+ scope: module', () => {
    const t = saveSpec(BASE, addNotesPatches(spec(BASE), [
      { id: 'a', text: 'x', screens: ['Detail'] },
      { id: 'b', text: '提到 A12 的列表', screens: [] },
      { id: 'c', text: 'y', scope: 'module' },
      { id: 'd', text: 'z', screens: ['List'] },
    ]));
    expect(notesForScreen(spec(t), 'Detail').map((n) => n.note.id)).toEqual(['a', 'b', 'c']);
    expect(notesForScreen(spec(t), 'List').map((n) => n.note.id)).toEqual(['c', 'd']);
    expect(firstLines('a\n\nb\nc')).toBe('a\nb');
  });
  it('改条目编号时，字段上的 note 标记同步', () => {
    const t = `${BASE}links:
  - { from: Detail, trigger: 点按钮, action: stay, note: "30.1" }
  - { from: List, trigger: 点, action: stay, note: ["30.1", "29.6"] }
`;
    expect(renameNoteMarkPatches(spec(t), '30.1', 'X1')).toEqual([
      { path: ['links', 0, 'note'], value: 'X1' },
      { path: ['links', 1, 'note'], value: ['X1', '29.6'] },
    ]);
  });
  it('落字段展示：标记所在字段 / lands / manual', () => {
    const t = `${BASE.replace('apis: none\n  - id: List', `apis: none
    display:
      - { kind: default, target: 列表红字, value: 尚未归档完, note: "29.6" }
  - id: List`)}`;
    const t2 = saveSpec(t, addNotesPatches(spec(t), [{ id: '29.6', text: 'x', screens: ['Detail'], lands: [{ screen: 'Detail', field: 'states' }], manual: '间距按图' }]));
    expect(landedWhere(analyze(spec(t2)).notes[0])).toEqual(['Detail › display', 'Detail › states', '人工检查']);
  });
});
