import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkSpec, checkSpecFile } from '../../spec-core/src/index';
import type { CheckContext } from '../../spec-core/src/check';
import { findingTitle, plainMessage } from '../src/renderer/src/lib/findings';
import { locale } from '../src/renderer/src/lib/i18n';
import { isDirErr, isNameErr, isPrefixErr, isTodoErr, rowErrors } from '../src/renderer/src/lib/pdfImport';
import { CJK } from '../scripts/i18n-scan.mjs';

type F = { id: string; level: string; message: string; screen?: string };

/** 检查器认的写法（要写进 spec 的内容），英文界面里也原样出现；其余测试数据全是英文 */
const SPEC_WORDS = ['按清单 Txx 原文', '按清单 T26 原文', '接口返回的 <字段> 原文', 'x 为空', 'page 为空', 'next 为空' /* 写进 spec 的连线条件 */, '见above', '表单' /* 接口文档里写的请求方式 */];
const strip = (s: string) => SPEC_WORDS.reduce((a, w) => a.split(w).join(''), s);

const field = (name: string, desc = '') => ({ name, desc, type: 'string' });
const entry = (ref: string, name: string, extra: Record<string, unknown> = {}) => ({
  ref, title: name, endpoint: name, endpointName: name, method: 'POST', methodKnown: false,
  fields: [field('page', '`W1`: a; `W2`: b'), field('plain'), field('extra'), field('next', '跳转页面 `BF1` `BF2`，可能为 null')], fieldsKnown: true,
  params: [{ name: 'id', required: true }], paramsKnown: true, ...extra,
});
const doc = { entries: [entry('1', 'a.do'), entry('2', 'b.do', { fieldsKnown: false, fields: [], paramsKnown: false, params: [], methodKnown: true }), entry('3', 'dup.do'), entry('4', 'dup.do'), entry('', 'n.do'), entry('5', 'm.do')] };

const YAML_ERROR = join(mkdtempSync(join(tmpdir(), 'sa-en-')), 'spec.yaml');
writeFileSync(YAML_ERROR, 'a: [');

const BROKEN = {
  version: 2,
  module: {
    dir: 'Modules/X', name: 'X',
    overviews: ['x/o.png', 'drafts/o.png'],
    entries: [{ to: 'Nope', from: 'Slow' }, { to: 'A', from: 'Gone' }, { to: 'A', from: 'Zed' }],
    tests_skip: [{ id: 'T9' }],
    notes: [
      1,
      { text: 'no id' },
      { id: 'n1', text: 'page Z9', image: 'x.png', screens: ['Nope'], scope: 'page', lands: [{ screen: 'Nope' }] },
      { id: 'n1', text: 'dup', image: 'drafts/n.png', skip: { kind: 'bad' } },
      { id: 'n2', text: 'see P1', ocr: true },
    ],
  },
  screens: [
    { kind: 'x' },
    { id: 'A', code: 'P1', kind: 'bad', draft: 'drafts/a.png', design: 'bad', dir: '/abs', attachments: ['x.png', 'drafts/y.png'],
      on: { back: 'bad', return_from_child: 'bad' }, states: { loading: '默认：x' },
      apis: [
        { ref: '1', branches: ['page', 'nothing', 'plain'], ignore: [{ value: 'W1' }] },
        { ref: '2', branches: ['q'] },
        { ref: '9' }, { ref: '2', endpoint: 'a.do' }, { endpoint: 'zz.do' }, { endpoint: 'dup.do' }, {},
        { pending: 'save', branches: ['z'] }, { ref: '1', pending: 'old' }, { ref: '1', branches: [{ field: 'page', values: ['W3'] }] },
        { endpoint: 'n.do' }, { ref: '5', branches: [{ field: 'next', values: ['BF9'] }] }, { ref: '1', branches: ['next'] }, { ref: '5' },
      ],
      messages: [{ component: 'bad' }, { component: 'bad', text: '见above', note: 'ghost' }],
      tests: ['T7'], tests_skip: [{ id: 'T8' }],
      inputs: [], display: [1, { kind: 'bad' }, { kind: 'default' }], calc: [1, { name: 'c' }, { examples: [1, 2] }] },
    { id: 'A', kind: 'swiftui', draft: 'none', design: 'direct', dir: 'nodir', apis: 'none' },
    { id: 'B', code: ' ', draft: 'none', apis: 'none', inputs: [{ field: 'f', rules: ['judge_on_blur'] }], dir: 3, display: 'x', calc: 'x' },
    { id: 'Page1', code: 'P1' },
    { id: 'S', kind: 'swiftui', draft: 'drafts/s.png', design: 'direct', apis: [{ ref: '1' }], open: [{ q: 'why?', blocks: 'all' }, { q: 'how?' }] },
    { id: 'V', variant_of: 'V' },
    { id: 'V2', variant_of: 'V', kind: 'swiftui' },
    { id: 'V3', variant_of: 'Nope', when: 'x' },
    { id: 'V4' , variant_of: 3 },
    { id: 'E1', existing: 'x' },
    { id: 'E2', existing: {} },
    { id: 'E3', existing: { file: 'gone.swift', class: 'C', change: 'modify' } },
    { id: 'E4', existing: { file: 'a.swift', class: 'C', change: 'none' } },
  ],
  links: [
    { from: 'Nope', action: 'bad', to: 'Nope2' },
    { from: 'A', trigger: 'confirm', action: 'push', present_style: 'x' },
    { from: 'A', trigger: 't', action: 'popTo', to: 'S', returns: {}, deviation: '', message: { component: 'toast' } },
    { from: 'E4', trigger: 't', action: 'push', to: 'A' },
  ],
  flows: [
    {},
    { id: 'F', screens: ['Nope'], state: [{ key: 'k' }], interrupts: [{ id: 'i', then: { to: 'Nope' }, message: { component: 'toast', text: '见above' } }], exit: [{ api: 'gone.do' }] },
    { id: 'F' },
  ],
};

const CTX: CheckContext = {
  apiDoc: doc as never,
  repoExists: true,
  dirExists: () => false,
  dirHasSwift: () => true,
  fileExists: () => false,
  repoFileExists: (f) => f !== 'gone.swift',
  repoFileHasType: () => false,
  classes: { Slow: undefined, Gone: false },
  tests: [{ id: 'T1', section: 'Main', text: 'tap save' }],
};

function all(): F[] {
  const out: F[] = [];
  for (const gate of ['design', 'accept'] as const) {
    out.push(...checkSpec(BROKEN, CTX, { gate }));
    out.push(...checkSpec('text', {}, { gate }));
    out.push(...checkSpec({ version: 1, module: {}, screens: [] }, {}, { gate }));
    out.push(...checkSpec({ screens: [{ id: 'A', apis: [{ ref: '1' }] }] }, { apiDoc: null }, { gate }));
    out.push(...checkSpec({ screens: [{ id: 'A', apis: [{ ref: '1' }] }] }, { tests: null }, { gate }));
    out.push(...checkSpec({ module: { entries: [{ from: 'C' }] }, screens: [{ id: 'A' }] }, { repoExists: false }, { gate }));
    out.push(...checkSpecFile(resolve(__dirname, '../../examples/demo/spec.yaml'), { gate }).findings);
    out.push(...checkSpecFile('/nonexistent/spec.yaml', { gate }).findings);
    out.push(...checkSpecFile(YAML_ERROR, { gate }).findings);
  }
  // S20（接口文档换版）要两版文档才出得来，按 apidiff.ts 的模板手写
  const s20 = [
    '接口文档换版：a.do 已从新版消失（影响：A、B）',
    '接口文档换版：a.do 已从新版消失（影响：（未找到引用页面））',
    '接口文档换版：a.do 改了路径 a.do → b.do（影响：A）',
    '接口文档换版：a.do 新增必填入参 x、y（影响：A；code 门 S16 会要求写进 params）',
    '接口文档换版：a.do page 取值 +W1、W2 −W3（影响：A；S04 已按新版重新核对）',
    '接口文档换版：a.do 返回字段 +x（影响：A）',
    '接口文档已换版（old.md → new.md）：确认改完后运行 check --accept-api-doc 记下这一版',
  ];
  out.push(...s20.map((message) => ({ id: 'S20', level: 'warn', message })));
  return out;
}

describe('英文界面下的检查消息', () => {
  beforeAll(() => { locale.value = 'en'; });
  afterAll(() => { locale.value = 'zh'; });

  it('触发到的规则足够多', () => {
    const ids = new Set(all().map((f) => f.id));
    const want = Array.from({ length: 22 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`);
    expect(want.filter((id) => !ids.has(id))).toEqual([]);
  });

  it('显示文字和悬停提示里不含中文', () => {
    const left = all().flatMap((f) => [plainMessage(f), findingTitle(f)].filter((s) => CJK.test(strip(s))).map((s) => `${f.id} ${s}`));
    expect([...new Set(left)]).toEqual([]);
  });

  it('切回中文，悬停提示是检查器原话', () => {
    locale.value = 'zh';
    for (const f of all()) expect(findingTitle(f)).toBe(`规则 ${f.id}｜${f.message}`);
    locale.value = 'en';
  });
});

describe('英文界面下的多页导入校验', () => {
  afterAll(() => { locale.value = 'zh'; });
  it('错误文字是英文，归类照常', () => {
    locale.value = 'en';
    const row = (name: string, prefix: string, dir: string | null = null) => ({ target: 'new' as const, name, prefix, dir });
    const errs = rowErrors([row('', ''), row('a/b', 'P'), row('m', ''), row('n', '1'), row('o', 'P', '/x'), row('p', 'P', 'd'), row('q', 'P', 'd')]);
    expect(errs.filter((e) => CJK.test(e))).toEqual([]);
    expect(errs.map(isTodoErr)).toEqual([true, false, true, false, false, false, false]);
    expect(errs.map(isNameErr)).toEqual([true, true, false, false, false, false, false]);
    expect(errs.map(isPrefixErr)).toEqual([false, false, true, true, false, false, false]);
    expect(errs.map(isDirErr)).toEqual([false, false, false, false, true, true, true]);
  });
});
