import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { saveSpec } from '../src/main/saveSpec';

const specFile = resolve(__dirname, '../../examples/_private/spec.yaml');
const HAS = existsSync(specFile); // 本地样例包不在时相关组跳过
const original = HAS ? readFileSync(specFile, 'utf8') : '';

function diffLines(a: string, b: string): { removed: string[]; added: string[] } {
  const A = a.split('\n');
  const B = b.split('\n');
  let i = 0;
  while (i < A.length && i < B.length && A[i] === B[i]) i++;
  let ea = A.length - 1;
  let eb = B.length - 1;
  while (ea >= i && eb >= i && A[ea] === B[eb]) { ea--; eb--; }
  return { removed: A.slice(i, ea + 1), added: B.slice(i, eb + 1) };
}

describe.skipIf(!HAS)('saveSpec 往返', () => {
  it('示例 spec.yaml 空补丁：与原文完全一致', () => {
    expect(saveSpec(original, [])).toBe(original);
  });

  it('改一个带行尾注释的标量：diff 只有那一行，注释与对齐还在', () => {
    const dir = String(parse(original).module.dir);
    const out = saveSpec(original, [{ path: ['module', 'dir'], value: `${dir}新` }]);
    const d = diffLines(original, out);
    expect(d.removed).toHaveLength(1);
    expect(d.added).toHaveLength(1);
    expect(d.removed[0]).toContain(`dir: ${dir}`);
    expect(d.added[0]).toMatch(new RegExp(`^  dir: ${dir}新\\s+# C01$`));
    expect(parse(out).module.dir).toBe(`${dir}新`);
  });

  it('改被引号包住的值：引号风格保持', () => {
    const src = 'a:\n  - ref: "13"   # 文档第 13 条\n    endpoint: x.do\n';
    const out = saveSpec(src, [{ path: ['a', 0, 'ref'], value: '14' }]);
    expect(out).toBe('a:\n  - ref: "14"   # 文档第 13 条\n    endpoint: x.do\n');
  });

  it('改流式映射里的一个值：只动这一个值', () => {
    const out = saveSpec(original, [{ path: ['links', 0, 'trigger'], value: '点叶子' }]);
    const d = diffLines(original, out);
    expect(d.removed).toHaveLength(1);
    expect(d.added[0]).toContain('trigger: 点叶子,');
    expect(d.added[0].replace('点叶子', '点叶子类别')).toBe(d.removed[0]);
  });

  it('块标量改成含换行的新值：下一行不被吞', () => {
    const src = 'k: |\n  old line\n  more\nnext: 1\n';
    const out = saveSpec(src, [{ path: ['k'], value: 'a\nb' }]);
    expect(parse(out)).toEqual({ k: 'a\nb', next: 1 });
  });

  it('新增键：追加在块映射末尾，缩进与同级一致', () => {
    const src = 'module:\n  name: x   # n\n  dir: d\nscreens: []\n';
    const out = saveSpec(src, [{ path: ['module', 'legacy'], value: '~/old' }]);
    expect(out).toBe('module:\n  name: x   # n\n  dir: d\n  legacy: ~/old\nscreens: []\n');
  });

  it('块列表末尾追加；删除块列表项与块映射键', () => {
    const src = 'l:\n  - a   # 第一\n  - b\nm:\n  x: 1\n  y: 2\n';
    const out = saveSpec(src, [{ path: ['l', 2], value: 'c' }, { op: 'delete', path: ['l', 0] }, { op: 'delete', path: ['m', 'x'] }]);
    expect(out).toBe('l:\n  - b\n  - c\nm:\n  y: 2\n');
  });

  it('集合值用流式写入，整份仍可解析；无法解析的原文拒绝写回', () => {
    const out = saveSpec('a: 1\nb: 2\n', [{ path: ['c'], value: { x: [1, 'y z'], n: null } }]);
    expect(parse(out)).toEqual({ a: 1, b: 2, c: { x: [1, 'y z'], n: null } });
    expect(() => saveSpec('a: [1\nb: 2\n', [{ path: ['a'], value: 1 }])).toThrow();
  });
});
