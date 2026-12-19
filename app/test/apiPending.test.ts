import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { saveSpec } from '../src/main/saveSpec';
import type { Spec } from '../src/shared/api';
import { addPendingPatches, pendingApis, pendingBadge, replacePendingPatches } from '../src/renderer/src/lib/apiPending';
import { apisOf, declaredBranches, screenPorts } from '../src/renderer/src/lib/branches';
import { apiUsage } from '../src/renderer/src/lib/apiList';
import { parseApiDoc } from '../../spec-core/src/apidoc';

const TEXT = `version: 1
module:
  name: m
screens:
  - id: Pick
    kind: form
    apis:
      - pending: 保存便签（文档还没给）
        when: 点确定
        branches:
          - field: page
            values: [W39, AK39]
        ignore:
          - value: AK39
            reason: 老页面
      - ref: 3
        endpoint: list.do
  - id: Other
    kind: form
    apis: none
  - id: Third
    kind: form
    apis:
      - pending: 查库存
links:
  - from: Pick
    trigger: 确定
    when: page=W39
    action: push
    to: Other
`;
const spec = () => parse(TEXT) as Spec;

describe('顶栏待文档接口计数', () => {
  it('按页面顺序数、title 列出「页面：用途」', () => {
    const b = pendingBadge(spec())!;
    expect(b.count).toBe(2);
    expect(b.text).toBe('2 个接口待文档');
    expect(b.title).toBe('Pick：保存便签（文档还没给）\nThird：查库存');
    expect(pendingApis(spec()).map((p) => [p.screen, p.index])).toEqual([['Pick', 0], ['Third', 0]]);
  });
  it('没有待文档接口 → null；pending 带了 ref / endpoint 不算；空用途不算', () => {
    expect(pendingBadge({ version: 1, module: { name: 'x' }, screens: [{ id: 'A', apis: [{ endpoint: 'a.do' }] }] } as unknown as Spec)).toBeNull();
    expect(pendingBadge({ version: 1, module: { name: 'x' }, screens: [{ id: 'A', apis: [{ pending: 'x', endpoint: 'a.do' }, { pending: '  ' }] }] } as unknown as Spec)).toBeNull();
    expect(pendingBadge({ version: 1, module: { name: 'x' }, screens: [{ id: 'A', apis: 'none' }, { id: 'B' }] } as unknown as Spec)).toBeNull();
  });
});

describe('添加 / 换成文档里的接口', () => {
  it('addPending：已有接口时追加，没有时新建 apis', () => {
    const out = parse(saveSpec(TEXT, addPendingPatches(spec(), 'Pick', '删除便签'))) as Spec;
    expect(apisOf(out.screens[0]).map((a) => a.pending ?? a.endpoint)).toEqual(['保存便签（文档还没给）', 'list.do', '删除便签']);
    const t2 = TEXT.replace('apis: none', 'apis: none').replace(/- id: Other\n    kind: form\n    apis: none/, '- id: Other\n    kind: form');
    const out2 = parse(saveSpec(t2, addPendingPatches(parse(t2) as Spec, 'Other', '新接口'))) as Spec;
    expect(out2.screens[1].apis).toEqual([{ pending: '新接口' }]);
    expect(addPendingPatches(spec(), 'Pick', '   ')).toEqual([]);
  });

  it('replacePending：保留 when / branches / ignore，删 pending，写 ref + endpoint（一条补丁 = 一次撤销）', () => {
    const patches = replacePendingPatches(spec(), 'Pick', 0, { ref: '7', endpointName: 'submit.do' });
    expect(patches).toHaveLength(1);
    const out = parse(saveSpec(TEXT, patches)) as Spec;
    const a = apisOf(out.screens[0])[0];
    expect(a).toEqual({
      ref: '7', endpoint: 'submit.do', when: '点确定',
      branches: [{ field: 'page', values: ['W39', 'AK39'] }],
      ignore: [{ value: 'AK39', reason: '老页面' }],
    });
    expect('pending' in a).toBe(false);
    // 另一条接口、其他页面没动
    expect(apisOf(out.screens[0])[1]).toEqual({ ref: 3, endpoint: 'list.do' });
    expect(out.screens[2].apis).toEqual([{ pending: '查库存' }]);
  });

  it('replacePending：没有 ref 的条目只写 endpoint；越界返回空', () => {
    const out = parse(saveSpec(TEXT, replacePendingPatches(spec(), 'Third', 0, { ref: '', endpointName: 'stock.do' }))) as Spec;
    expect(out.screens[2].apis).toEqual([{ endpoint: 'stock.do' }]);
    expect(replacePendingPatches(spec(), 'Third', 5, { ref: '', endpointName: 'x' })).toEqual([]);
    expect(replacePendingPatches(spec(), 'Nope', 0, { ref: '', endpointName: 'x' })).toEqual([]);
  });
});

describe('待文档接口的分支端口：用手填 values', () => {
  it('没文档、有文档都一样；连线 / 忽略覆盖逻辑照常', () => {
    const s = spec();
    const api = apisOf(s.screens[0])[0];
    expect(declaredBranches(api, null)).toEqual([{ field: 'page', values: ['W39', 'AK39'], manual: true, noValues: false }]);
    const doc = parseApiDoc('### 1. x\n\n- 接口：`/a/list.do`　方式：表单\n');
    expect(declaredBranches(api, doc).map((b) => b.values)).toEqual([['W39', 'AK39']]);
    const ports = screenPorts(s.screens[0], s.links ?? [], null);
    expect(ports.map((p) => [p.key, p.state, p.to])).toEqual([['page=W39', 'linked', 'Other'], ['page=AK39', 'ignored', undefined]]);
  });
  it('只写了字段名、没手填取值：声明在，但没有端口（noValues）', () => {
    const api = { pending: '查', branches: ['page'] };
    const d = declaredBranches(api, null);
    expect(d).toEqual([{ field: 'page', values: [], manual: false, noValues: true }]);
  });
});

describe('接口用量统计：待文档接口不计入也不报错', () => {
  it('apiUsage 跳过 pending', () => {
    const doc = parseApiDoc('### 3. 列表\n\n- 接口：`/a/list.do`　方式：表单\n');
    const u = apiUsage(doc, spec());
    expect(u).toHaveLength(1);
    expect(u[0].pages).toEqual(['Pick']);
  });
});
