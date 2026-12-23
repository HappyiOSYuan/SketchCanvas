/**
 * 漏网扫描：app/src/renderer 和 app/src/main 里（不含注释、正则、类型）还有哪些中文字面量 / 模板文字不在 t() 里。
 * 用法：npm run i18n:scan [-- 路径片段…]；有漏网时 exit 1。
 * 允许清单：scripts/i18n-allow/*.json，内容 [{ "file": "src/…", "text": "原文或 *", "reason": "…" }]。
 * 扫描函数同时给 test/i18n.test.ts 用（收集 t('…') 的 key）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { parse as parseSfc } from 'vue/compiler-sfc';

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
/** 汉字和中文标点（英文界面里同样不该出现） */
export const CJK = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const T_NAMES = new Set(['t', 'tShared']);

function walkFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walkFiles(p);
    return /\.(ts|vue)$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

/** 一段 TS 代码：t() 第一个参数里的字面量记进 keys，其余含中文的记进 loose */
function scanCode(code, lineBase, out) {
  const sf = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const line = (n) => lineBase + sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const isText = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
  const loose = (text, n) => { if (CJK.test(text)) out.loose.push({ text, line: line(n) }); };

  /** t 的第一个参数：直接的字面量，或 a ? '甲' : '乙'、x || '甲' 这类 */
  function key(n) {
    if (isText(n)) out.keys.push({ text: n.text, line: line(n) });
    else if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) key(n.expression);
    else if (ts.isConditionalExpression(n)) { visit(n.condition); key(n.whenTrue); key(n.whenFalse); }
    else if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.BarBarToken || n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) { key(n.left); key(n.right); }
    else visit(n);
  }
  function visit(n) {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && T_NAMES.has(n.expression.text) && n.arguments.length) {
      key(n.arguments[0]);
      n.arguments.slice(1).forEach(visit);
      return;
    }
    if (isText(n)) loose(n.text, n);
    else if (ts.isTemplateExpression(n)) {
      // 整个模板算一条，插值处写成 ${}
      loose(n.head.text + n.templateSpans.map((s) => `\${}${s.literal.text}`).join(''), n);
      n.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
}

/** 模板 AST：静态文字、静态属性、各种表达式 */
function scanTemplate(node, out) {
  const expr = (e) => {
    if (!e?.content) return;
    // 对象字面量要包一层括号才按表达式解析；语句（v-on 里的多条）原样解析
    const src = e.content.trim().startsWith('{') ? `(${e.content})` : e.content;
    scanCode(src, e.loc.start.line, out);
  };
  const text = (s, loc) => { const v = s.trim(); if (CJK.test(v)) out.loose.push({ text: v, line: loc.start.line }); };
  if (node.type === 2) text(node.content, node.loc); // TEXT
  else if (node.type === 5) expr(node.content); // INTERPOLATION
  else if (node.type === 1) {
    for (const p of node.props) {
      if (p.type === 6) { if (p.value) text(p.value.content, p.value.loc); }
      else {
        if (p.arg && !p.arg.isStatic) expr(p.arg);
        expr(p.exp);
      }
    }
  }
  for (const c of node.children ?? []) scanTemplate(c, out);
}

export function scanFile(path) {
  const out = { keys: [], loose: [] };
  const source = readFileSync(path, 'utf8');
  if (!path.endsWith('.vue')) scanCode(source, 1, out);
  else {
    const { descriptor, errors } = parseSfc(source, { filename: path });
    if (errors.length) throw new Error(`${path}: ${errors[0].message}`);
    for (const s of [descriptor.script, descriptor.scriptSetup]) if (s) scanCode(s.content, s.loc.start.line, out);
    if (descriptor.template?.ast) scanTemplate(descriptor.template.ast, out);
  }
  return out;
}

const rel = (p) => relative(APP_DIR, p).split(sep).join('/');

/** dirs 相对 app/；返回 { keys, loose }，每项带 file / line / text */
export function scan(dirs) {
  const keys = [];
  const loose = [];
  for (const dir of dirs) {
    for (const p of walkFiles(join(APP_DIR, dir))) {
      const r = scanFile(p);
      keys.push(...r.keys.map((x) => ({ file: rel(p), ...x })));
      loose.push(...r.loose.map((x) => ({ file: rel(p), ...x })));
    }
  }
  return { keys, loose };
}

export function readAllow() {
  const dir = join(APP_DIR, 'scripts', 'i18n-allow');
  return readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

function main(filters) {
  const allow = readAllow();
  const used = new Set();
  const left = scan(['src/renderer', 'src/main']).loose.filter((x) => {
    const hit = allow.find((a) => a.file === x.file && (a.text === '*' || a.text === x.text));
    if (hit) used.add(hit);
    return !hit && (!filters.length || filters.some((f) => x.file.includes(f)));
  });
  for (const x of left) process.stdout.write(`${x.file}:${x.line}  ${JSON.stringify(x.text)}\n`);
  for (const a of allow) if (!used.has(a)) process.stdout.write(`(允许清单里没用到的项) ${a.file}  ${JSON.stringify(a.text)}\n`);
  const bad = allow.filter((a) => !a.reason);
  for (const a of bad) process.stdout.write(`(允许清单缺原因) ${a.file}  ${JSON.stringify(a.text)}\n`);
  process.stdout.write(left.length || bad.length ? `漏网 ${left.length} 处\n` : '没有漏网\n');
  if (left.length || bad.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
