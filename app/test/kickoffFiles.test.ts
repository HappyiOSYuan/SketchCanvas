import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { skillIn, toolCmd, toolSh, writeKickoffFiles } from '../src/main/kickoffFiles';
import { runTool } from '../src/main/specToolRun';
import { portableKickoffCommand } from '../src/renderer/src/lib/kickoff';

const repo = resolve(__dirname, '../..');
const target = { exe: '/Applications/Sketch Canvas.app/Contents/MacOS/Sketch Canvas', script: '/x/spec-tool.js' };
const temp = () => mkdtempSync(join(tmpdir(), 'sa-kick-'));
function demo(name = '包 目录') {
  // 先复制到英文目录再改名：Node 22 的 cpSync 在 Windows 上目标含中文时会写到别处
  const root = temp();
  const dir = join(root, name);
  cpSync(join(repo, 'examples/demo'), join(root, 'copy'), { recursive: true });
  renameSync(join(root, 'copy'), dir);
  return dir;
}
/** 收下命令行输出 */
function capture(fn: () => number) {
  let out = '';
  const grab = (s: unknown) => { out += String(s); return true; };
  const a = vi.spyOn(process.stdout, 'write').mockImplementation(grab);
  const b = vi.spyOn(process.stderr, 'write').mockImplementation(grab);
  try { return { code: fn(), out }; } finally { a.mockRestore(); b.mockRestore(); }
}

afterEach(() => vi.restoreAllMocks());

describe('开工流程的选择', () => {
  it('仓库里有 skill/SKILL.md 走原流程，没有走自带流程', () => {
    const root = temp();
    mkdirSync(join(root, 'skill'));
    writeFileSync(join(root, 'skill/SKILL.md'), '');
    expect(skillIn(root)).toBe(join(root, 'skill', 'SKILL.md'));
    expect(skillIn(temp())).toBeNull();
  });
  it('指令一行，win32 路径用 /', () => {
    expect(portableKickoffCommand('便签', '/a b/便签', 'darwin')).toBe('按需求包新建 便签：先读 /a b/便签/ai/AI_FLOW.md，照它执行。需求包目录：/a b/便签');
    expect(portableKickoffCommand('便\n签', 'C:\\a\\包\\', 'win32')).toBe('按需求包新建 便 签：先读 C:/a/包/ai/AI_FLOW.md，照它执行。需求包目录：C:/a/包');
  });
});

describe('写进需求包的内容', () => {
  it('ai/ 四个文件与仓库原文一致，plan/ 是新流程的样子，别的文件不动，重复写覆盖', () => {
    const dir = demo();
    mkdirSync(join(dir, 'ai'));
    writeFileSync(join(dir, 'ai/note.txt'), '用户的');
    writeFileSync(join(dir, 'ai/AI_FLOW.md'), '旧');
    const spec = readFileSync(join(dir, 'spec.yaml'), 'utf8');
    writeKickoffFiles(dir, target);
    expect(readdirSync(join(dir, 'ai')).sort()).toEqual(['AI_FLOW.md', 'SPEC_FORMAT.md', 'note.txt', 'tool.cmd', 'tool.sh']);
    expect(readFileSync(join(dir, 'ai/AI_FLOW.md'), 'utf8')).toBe(readFileSync(join(repo, 'skill/AI_FLOW.md'), 'utf8'));
    expect(readFileSync(join(dir, 'ai/SPEC_FORMAT.md'), 'utf8')).toBe(readFileSync(join(repo, 'docs/SPEC_FORMAT.md'), 'utf8'));
    expect(readFileSync(join(dir, 'spec.yaml'), 'utf8')).toBe(spec);
    const plan = readFileSync(join(dir, 'plan/plan.md'), 'utf8');
    expect(plan).toContain('## 2. 骨架\n');
    for (const old of ['Tools/', 'svn', '主控', 'trunk', '执行 skill', '派设计', '骨架命令']) expect(plan).not.toContain(old);
    const screens = readdirSync(join(dir, 'plan/screens'));
    const page = readFileSync(join(dir, 'plan/screens', screens[0]), 'utf8');
    expect(page).toMatch(/草稿图：drafts\//);
    expect(page).not.toContain(dir);
  });

  it('写不进就抛错', () => {
    const dir = demo();
    writeFileSync(join(dir, 'ai'), '占住了目录名');
    expect(() => writeKickoffFiles(dir, target)).toThrow();
    const bad = demo('b');
    writeFileSync(join(bad, 'spec.yaml'), 'a: [');
    expect(() => writeKickoffFiles(bad, target)).toThrow(/解析失败/);
  });

  it('AI_FLOW.md 提到的命令和文件都真实存在', () => {
    const dir = demo();
    writeKickoffFiles(dir, target);
    const flow = readFileSync(join(dir, 'ai/AI_FLOW.md'), 'utf8');
    for (const f of ['spec.yaml', 'drafts', 'plan/plan.md', 'plan/screens', 'plan/tests.md', 'ai/SPEC_FORMAT.md', 'ai/tool.sh', 'ai/tool.cmd']) expect(existsSync(join(dir, f)), f).toBe(true);
    const cmds = [...flow.matchAll(/sh ai\/tool\.sh ([^`\n]+)`/g)].map((m) => m[1].trim().split(' '));
    expect(cmds.length).toBeGreaterThanOrEqual(4);
    for (const args of cmds) expect([0, 1], args.join(' ')).toContain(capture(() => runTool(args, dir)).code);
    const plan = readFileSync(join(dir, 'plan/plan.md'), 'utf8');
    for (const h of ['方向门', '写代码前要问的问题', '执行顺序', '类名']) expect(plan).toContain(h);
    for (const h of ['漏网记录']) expect(readFileSync(join(dir, 'ai/SPEC_FORMAT.md'), 'utf8')).toContain(h);
  });
});

describe('检查工具', () => {
  it('默认用包里的 spec.yaml；退出码同命令行', () => {
    const dir = demo();
    const ok = capture(() => runTool(['check', '--gate', 'design'], dir));
    expect(ok.code).toBe(0);
    expect(existsSync(join(dir, 'report.md'))).toBe(true);
    expect(capture(() => runTool(['check', '--gate', 'nope'], dir)).code).toBe(2);
    expect(capture(() => runTool(['escapes'], dir)).out).toContain('漏网记录汇总');
    expect(capture(() => runTool(['plan'], dir)).out).toContain('已生成');
    expect(capture(() => runTool(['toString'], dir)).code).toBe(2);
  });

  it('tool.cmd：CRLF、% 转义、不用标签', () => {
    const s = toolCmd({ exe: 'C:\\安装 目录\\100%\\Sketch Canvas.exe', script: "C:\\a&b\\spec-tool.js" });
    expect(s).toContain('set "_exe=C:\\安装 目录\\100%%\\Sketch Canvas.exe"\r\n');
    expect(s).toContain('set "_js=C:\\a&b\\spec-tool.js"\r\n');
    expect(s.replaceAll('\r\n', '')).not.toContain('\n');
    expect(s).not.toMatch(/^:|goto/m);
    expect(s.indexOf('chcp 65001')).toBeLessThan(s.indexOf('安装'));
    expect(s).toContain('exit /b 127');
  });

  it.skipIf(process.platform === 'win32')('tool.sh：路径里有空格、中文、引号、$ 也原样传给应用；退出码传回；找不到是 127', () => {
    const root = join(temp(), `安 装'"$x`);
    mkdirSync(join(root, '包/ai'), { recursive: true });
    const exe = join(root, 'Sketch Canvas');
    writeFileSync(exe, '#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE|$SKETCH_CANVAS_PKG|$1|$2|$3"\nexit 1\n');
    chmodSync(exe, 0o755);
    const sh = join(root, '包/ai/tool.sh');
    writeFileSync(sh, toolSh({ exe, script: join(root, 's.js') }));
    const run = () => spawnSync('sh', [sh, 'check', 'a b'], { cwd: tmpdir(), encoding: 'utf8', env: { HOME: root, PATH: '/usr/bin:/bin' } });
    const r = run();
    expect(r.status).toBe(1);
    const real = execFileSync('sh', ['-c', 'cd "$1" && pwd', 'x', join(root, '包')], { encoding: 'utf8' }).trim();
    expect(r.stdout.trim()).toBe(`1|${real}|${join(root, 's.js')}|check|a b`);
    // 写入的应用没了、备用位置也没有
    writeFileSync(sh, toolSh({ exe: join(root, 'gone'), script: 's.js' }).replace("'/Applications/Sketch Canvas.app'", "'/nonexistent'"));
    const lost = run();
    expect(lost.status).toBe(127);
    expect(lost.stderr).toContain('找不到 Sketch Canvas');
  });
});
