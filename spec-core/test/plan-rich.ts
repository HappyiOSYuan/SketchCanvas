// 计划生成的样例：盖住按旧流程措辞的各个小节（快照和新流程测试共用）
import type { PlanContext } from '../src/plan.js';
import type { Spec } from '../src/types.js';

const sc = (id: string, extra: object = {}) => ({
  id, title: id, kind: 'form', draft: `drafts/${id}.png`, design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' }, ...extra,
});

export function richSpec(): Spec {
  return {
    version: 1,
    module: {
      name: '便签', repo: '/tmp/repo', dir: 'Modules/便签', prefix: 'Memo', services: ['noteSave'],
      overviews: ['drafts/overview/a.png'],
      entries: [{ from: 'HomeRouter', trigger: '菜单', to: 'List', action: 'push' }],
      tests_skip: [{ id: 'T99', reason: '不做' }],
      notes: [{ id: '1.1', text: '1.1 按时间倒序', image: 'drafts/notes/a.png', screens: ['List'], ocr: true }],
    },
    screens: [
      sc('List', { apis: [{ pending: '列表', when: '进入' }], attachments: ['drafts/notes/a.png'] }),
      sc('Edit', { design: 'directions', dir: 'Modules/便签/Edit' }),
      sc('Empty', { variant_of: 'List', when: '没有数据', attachments: ['drafts/notes/b.png'] }),
      sc('Old', { existing: { file: 'A/Old.swift', class: 'GFOld', change: 'none' }, attachments: ['drafts/notes/c.png'] }),
      sc('Shared', { existing: { file: 'A/Shared.swift', class: 'GFShared', change: 'modify' }, note: '加一个回调' }),
      sc('Done'),
    ],
    links: [
      { from: 'List', trigger: '点行', action: 'push', to: 'Edit' },
      { from: 'List', trigger: '点设置', action: 'push', to: 'Old' },
      { from: 'Edit', trigger: '确定', action: 'push', to: 'Shared' },
    ],
    flows: [{ id: 'f', name: '编辑', screens: ['Edit'], state: [{ key: 'k', start: 'a', show_on: 'b' }] }],
    decisions: [{ about: 'x', text: '决定', source: '用户' }],
  } as unknown as Spec;
}

export function richCtx(): PlanContext {
  return {
    specDir: '/tmp/pkg', errors: 1, warns: 2, existing: ['GFMemoDone'], acceptS08: 3, testCount: { cases: 4, manual: 5 },
    codeQuestions: [{ id: 'S05', level: 'error', message: '缺 on', screen: 'List' }],
    suggestions: [{ testId: 'T01', screen: 'List', reasons: ['标题'] }],
  } as unknown as PlanContext;
}
