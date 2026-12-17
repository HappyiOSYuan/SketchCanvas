import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { newScreen } from '../../spec-core/src/defaults';
import { buildSkeleton } from '../src/main/create';
import { saveSpec } from '../src/main/saveSpec';
import type { SpecPatch } from '../src/main/saveSpec';
import type { Spec } from '../src/shared/api';
import {
  addApiPatches, addAttachmentPatches, addLinkPatches, addOverviewPatches, removeAttachmentPatches, addScreenPatches, appendTo, cleanLink, confirmAllPatches, removeApiPatches, removeIndices, removeLinkPatches,
  removeScreenInfo, removeScreenPatches, renameScreenPatches, replaceLinkPatches, screenSet, setPath, uniqueId,
} from '../src/renderer/src/lib/specEdit';

const SAMPLE = resolve(__dirname, '../../examples/_private/spec.yaml');
const HAS = existsSync(SAMPLE); // 本地样例包不在时依赖它的组跳过
const original = HAS ? readFileSync(SAMPLE, 'utf8') : 'version: 1\nscreens: []\nlinks: []\n';
const comments = (t: string) => t.split('\n').filter((l) => /^\s*#/.test(l) || /\s#\s/.test(l)).length;
const run = (text: string, patches: SpecPatch[]) => saveSpec(text, patches);
const P = (t: string) => parse(t) as Spec;

describe.skipIf(!HAS)('改页面 id 同步所有引用', () => {
  const spec = P(original);
  const out = run(original, renameScreenPatches(spec, 'NumReInput', 'NumInput', { from: 'drafts/NumReInput.png', to: 'drafts/NumInput.png' }));
  const after = P(out);

  it('screens.id、draft、links 的 from / to、flows.screens 都改了，旧 id 不再出现在任何引用里', () => {
    expect(after.screens.some((s) => s.id === 'NumReInput')).toBe(false);
    expect(after.screens.find((s) => s.id === 'NumInput')!.draft).toBe('drafts/NumInput.png');
    expect((after.links ?? []).some((l) => l.from === 'NumReInput' || l.to === 'NumReInput')).toBe(false);
    expect((after.links ?? []).filter((l) => l.to === 'NumInput').length).toBe((spec.links ?? []).filter((l) => l.to === 'NumReInput').length);
    expect(after.flows![0].screens).toContain('NumInput');
    expect(after.flows![0].screens).not.toContain('NumReInput');
  });

  it('注释一条不少；链接条数、页面数不变', () => {
    expect(comments(out)).toBe(comments(original));
    expect(after.links).toHaveLength(spec.links!.length);
    expect(after.screens).toHaveLength(spec.screens.length);
  });

  it('入口 entries.to 也同步', () => {
    const o2 = run(original, renameScreenPatches(spec, 'CategoryList', 'CatList'));
    expect(P(o2).module.entries![0].to).toBe('CatList');
  });
});

describe.skipIf(!HAS)('连线增删改：写回 YAML 后注释仍在', () => {
  const spec = P(original);
  it('新增：末尾追加一行，结构正确', () => {
    const out = run(original, addLinkPatches(spec, { from: 'MainInput', trigger: '新触发', action: 'stay', when: 'page=W39' }));
    expect(P(out).links).toHaveLength(spec.links!.length + 1);
    expect(P(out).links!.at(-1)).toEqual({ from: 'MainInput', trigger: '新触发', when: 'page=W39', action: 'stay' });
    expect(comments(out)).toBe(comments(original));
  });
  it('修改：只换这一条（含 deviation）', () => {
    const i = spec.links!.findIndex((l) => l.from === 'MixingList' && l.to === 'SupplierMultipleChoiceList');
    const l = { ...spec.links![i], deviation: '新的偏离原因（用户 2026-12-16）' };
    const out = run(original, replaceLinkPatches(i, l));
    expect(P(out).links![i].deviation).toBe('新的偏离原因（用户 2026-12-16）');
    expect(P(out).links!.filter((_, j) => j !== i)).toEqual(spec.links!.filter((_, j) => j !== i));
    expect(comments(out)).toBe(comments(original));
  });
  it('删除：其余不动', () => {
    const out = run(original, removeLinkPatches(spec, 3));
    expect(P(out).links).toHaveLength(spec.links!.length - 1);
    expect(P(out).links![3]).toEqual(spec.links![4]);
    expect(comments(out)).toBe(comments(original));
  });
  it('cleanLink：无目标动作不写 to，非 present 不写 present_style，空值去掉，present 补 present_style', () => {
    expect(cleanLink({ from: 'A', trigger: 't', action: 'stay', to: 'B', when: '  ' } as never)).toEqual({ from: 'A', trigger: 't', action: 'stay' });
    expect(cleanLink({ from: 'A', trigger: 't', action: 'push', to: 'B', present_style: 'full_screen', pass: { '': 'x', k: 'v', e: '' } } as never)).toEqual({ from: 'A', trigger: 't', action: 'push', to: 'B', pass: { k: 'v' } });
    expect(cleanLink({ from: 'A', trigger: 't', action: 'present', to: 'B' } as never).present_style).toBe('full_screen');
  });
});

describe.skipIf(!HAS)('删页面', () => {
  const spec = P(original);
  it('连线（出 + 入）、入口、flows 成员一起删，页面本身移除', () => {
    const info = removeScreenInfo(spec, 'CategoryList');
    expect(info.links).toBe((spec.links ?? []).filter((l) => l.from === 'CategoryList' || l.to === 'CategoryList').length);
    expect(info.entries).toBe(1);
    const out = P(run(original, removeScreenPatches(spec, 'CategoryList')));
    expect(out.screens.some((s) => s.id === 'CategoryList')).toBe(false);
    expect((out.links ?? []).some((l) => l.from === 'CategoryList' || l.to === 'CategoryList')).toBe(false);
    expect(out.module.entries ?? []).toHaveLength(0);
    expect(out.links).toHaveLength(spec.links!.length - info.links);
  });
  it('flows 里的成员关系同步去掉', () => {
    const out = P(run(original, removeScreenPatches(spec, 'NumReInput')));
    expect(out.flows![0].screens).not.toContain('NumReInput');
  });
  it('列表删光时写回 []，之后还能继续追加', () => {
    let t = 'version: 1\nlinks:\n  - { from: A, trigger: x, action: stay }\n  - { from: B, trigger: y, action: stay }\n';
    t = run(t, removeIndices(P(t), ['links'], [0, 1]));
    expect(P(t).links).toEqual([]);
    t = run(t, appendTo(P(t), ['links'], { from: 'C', trigger: 'z', action: 'stay' }));
    expect(P(t).links).toEqual([{ from: 'C', trigger: 'z', action: 'stay' }]);
    expect(t).toContain('links:\n  - {');
  });
});

describe('空包里新增页面与连线（skeleton 的 screens: []）', () => {
  it('第一次追加把 screens 改成块列表，之后每项各占一行；links 缺失时自动建', () => {
    let t = buildSkeleton({ repo: '/x/trunk', name: '便签', prefix: 'MP', dir: 'Modules/便签' });
    const add = (p: SpecPatch[]) => { t = run(t, p); };
    for (const id of ['Page1', 'Page2']) {
      const s = newScreen({ id });
      delete (s as { title?: string }).title;
      add(addScreenPatches(P(t), s));
    }
    add(addLinkPatches(P(t), { from: 'Page1', trigger: '点按钮', action: 'push', to: 'Page2' }));
    add(addLinkPatches(P(t), { from: 'Page2', trigger: '返回', action: 'stay' }));
    const y = P(t);
    expect(y.screens.map((s) => s.id)).toEqual(['Page1', 'Page2']);
    expect(y.screens[0].title).toBeUndefined();
    expect(y.screens[0].states!.loading).toMatch(/^默认：/);
    expect(y.links).toHaveLength(2);
    expect(t.split('\n').filter((l) => l.startsWith('  - {')).length).toBe(4);
    expect(t).not.toContain('screens: [');
  });

  it('uniqueId 不与现有重复', () => {
    expect(uniqueId(['Page1', 'Page3'], 'Page')).toBe('Page2');
    expect(uniqueId([], 'Page')).toBe('Page1');
  });
});

describe('页面字段写入', () => {
  it('缺的上级层级一次建好（states 不存在时写 states.loading）', () => {
    const t = 'screens:\n  - { id: A, kind: form }\n';
    const out = run(t, screenSet(P(t) as Spec, 'A', ['states', 'loading'], 'skeleton'));
    expect(P(out).screens[0]).toEqual({ id: 'A', kind: 'form', states: { loading: 'skeleton' } });
  });
  it('setPath 上级已存在时就是普通写入', () => {
    expect(setPath({ a: { b: 1 } }, ['a', 'c'], 2)).toEqual([{ path: ['a', 'c'], value: 2 }]);
    expect(setPath({ a: null }, ['a', 'c', 'd'], 2)).toEqual([{ path: ['a'], value: { c: { d: 2 } } }]);
  });
  it('确认默认：去掉「默认：」前缀，其余原样', () => {
    const s = newScreen({ id: 'A' });
    const spec = { screens: [s] } as unknown as Spec;
    const out = run('screens:\n  - ' + JSON.stringify(s) + '\n', confirmAllPatches(spec, 'A'));
    const st = P(out).screens[0].states!;
    expect(st.loading).toBe('skeleton（骨架屏，不用 HUD）');
    expect(st.empty).toBe('工程空态插图 jly_empty_data + 接口 message');
    expect(Object.values(st).some((v) => String(v).startsWith('默认'))).toBe(false);
  });
});

describe('接口与 branches 写出的 YAML 形状', () => {
  const base = 'screens:\n  - id: A\n    kind: form\n  - id: B\n    kind: form\n    apis: none\n';
  it('加接口：apis 缺失 / 写成 none 时新建列表；ref 文档没编号就不写', () => {
    let t = run(base, addApiPatches(P(base), 'A', { endpoint: 'getItemDetail.do' }));
    expect(P(t).screens[0].apis).toEqual([{ endpoint: 'getItemDetail.do' }]);
    t = run(t, addApiPatches(P(t), 'A', { ref: '13', endpoint: 'judge.do' }));
    expect(P(t).screens[0].apis).toEqual([{ endpoint: 'getItemDetail.do' }, { ref: '13', endpoint: 'judge.do' }]);
    const t2 = run(base, addApiPatches(P(base), 'B', { ref: '2', endpoint: 'x.do' }));
    expect(P(t2).screens[1].apis).toEqual([{ ref: '2', endpoint: 'x.do' }]);
  });
  it('去掉接口：删光时连 apis 键一起删（让 S02 继续提醒）', () => {
    let t = run(base, addApiPatches(P(base), 'A', { endpoint: 'a.do' }));
    t = run(t, addApiPatches(P(t), 'A', { endpoint: 'b.do' }));
    t = run(t, removeApiPatches(P(t), 'A', 0));
    expect(P(t).screens[0].apis).toEqual([{ endpoint: 'b.do' }]);
    t = run(t, removeApiPatches(P(t), 'A', 0));
    expect('apis' in P(t).screens[0]).toBe(false);
  });
  it('branches：文档列了取值写字符串；没列写 { field, values }', () => {
    let t = run(base, addApiPatches(P(base), 'A', { ref: '13', endpoint: 'judge.do' }));
    t = run(t, screenSet(P(t), 'A', ['apis', 0, 'branches'], ['page']));
    expect(P(t).screens[0].apis).toEqual([{ ref: '13', endpoint: 'judge.do', branches: ['page'] }]);
    t = run(t, screenSet(P(t), 'A', ['apis', 0, 'branches'], ['page', { field: 'status', values: [] }]));
    t = run(t, screenSet(P(t), 'A', ['apis', 0, 'branches'], ['page', { field: 'status', values: ['1', '2'] }]));
    expect((P(t).screens[0].apis as { branches: unknown[] }[])[0].branches).toEqual(['page', { field: 'status', values: ['1', '2'] }]);
  });
  it('忽略取值：追加 { value, field, reason }，改原因只动 reason', () => {
    let t = run(base, addApiPatches(P(base), 'A', { endpoint: 'judge.do' }));
    t = run(t, screenSet(P(t), 'A', ['apis', 0, 'ignore'], [{ value: 'BF39', reason: '' }]));
    t = run(t, screenSet(P(t), 'A', ['apis', 0, 'ignore', 0, 'reason'], '只能从 MixingList 点进（用户 2026-12-11）'));
    expect((P(t).screens[0].apis as { ignore: unknown[] }[])[0].ignore).toEqual([{ value: 'BF39', reason: '只能从 MixingList 点进（用户 2026-12-11）' }]);
  });
});

describe('附图与总览图写回', () => {
  const base = buildSkeleton({ repo: '/x/trunk', name: '便签', prefix: 'MP', dir: 'Modules/便签' });
  const withPages = () => {
    let t = base;
    for (const id of ['A', 'B']) {
      const s = newScreen({ id });
      delete (s as { title?: string }).title;
      t = run(t, addScreenPatches(P(t), s));
    }
    return t;
  };
  it('附图：追加、再追加、删到空（键一起删），其它页和注释不受影响', () => {
    let t = withPages();
    t = run(t, addAttachmentPatches(P(t), 'A', 'drafts/notes/20261217-101500-1.png'));
    t = run(t, addAttachmentPatches(P(t), 'A', 'drafts/notes/20261217-101500-2.png'));
    expect(P(t).screens[0].attachments).toEqual(['drafts/notes/20261217-101500-1.png', 'drafts/notes/20261217-101500-2.png']);
    expect(P(t).screens[1].attachments).toBeUndefined();
    expect(parse(t).screens[0].id).toBe('A');
    t = run(t, removeAttachmentPatches(P(t), 'A', 0));
    expect(P(t).screens[0].attachments).toEqual(['drafts/notes/20261217-101500-2.png']);
    t = run(t, removeAttachmentPatches(P(t), 'A', 0));
    expect('attachments' in P(t).screens[0]).toBe(false);
    expect(removeAttachmentPatches(P(t), 'A', 0)).toEqual([]);
  });
  it('总览图：module.overviews 追加，module 其它字段原样', () => {
    let t = withPages();
    const before = P(t).module;
    t = run(t, addOverviewPatches(P(t), 'drafts/overview/20261217-101500.png'));
    t = run(t, addOverviewPatches(P(t), 'drafts/overview/20261217-111500.png'));
    expect(P(t).module.overviews).toEqual(['drafts/overview/20261217-101500.png', 'drafts/overview/20261217-111500.png']);
    expect({ ...P(t).module, overviews: undefined }).toEqual({ ...before, overviews: undefined });
  });
});
