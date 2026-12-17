import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { clearInboxItem } from './create';
import { draftAbs, renameDraftFile, writeDraftFile } from './draftFiles';

/**
 * 自上次保存以来的「未落盘」副作用，按包目录记：
 * - written：这段时间新写进 drafts/ 的图（相对路径；覆盖已有文件的不记）
 * - inboxDone：已拆完、等保存成功后才删的 inbox 文件
 * 保存成功 → 删 inbox 文件；丢弃（不保存）→ 删新写的图，inbox 留着下次再拆。
 */
interface Entry { written: Set<string>; inboxDone: Set<string> }
const table = new Map<string, Entry>();

const keyOf = (dir: string) => resolve(dir);
function entry(dir: string): Entry {
  const k = keyOf(dir);
  let e = table.get(k);
  if (!e) { e = { written: new Set(), inboxDone: new Set() }; table.set(k, e); }
  return e;
}

/** 写 draft 图并登记（只登记写之前不存在的新文件）。 */
export function writeTracked(dir: string, rel: string, data: Uint8Array): boolean {
  const abs = draftAbs(dir, rel);
  const existed = !!abs && existsSync(abs);
  const ok = writeDraftFile(dir, rel, data);
  if (ok && abs && !existed) entry(dir).written.add(rel);
  return ok;
}

/** 改名并让登记跟着走。 */
export function renameTracked(dir: string, from: string, to: string): boolean {
  const ok = renameDraftFile(dir, from, to);
  if (ok) {
    const e = table.get(keyOf(dir));
    if (e?.written.delete(from)) e.written.add(to);
  }
  return ok;
}

/** 登记一张 inbox 图已拆完（保存后才真删）。 */
export function markInboxDone(dir: string, file: string): void {
  entry(dir).inboxDone.add(file);
}

export function inboxDoneOf(dir: string): Set<string> {
  return table.get(keyOf(dir))?.inboxDone ?? new Set();
}

/** 保存成功：删登记的 inbox 文件，清表。 */
export function commitSave(dir: string): void {
  const e = table.get(keyOf(dir));
  if (!e) return;
  for (const f of e.inboxDone) clearInboxItem(dir, f);
  table.delete(keyOf(dir));
}

function pruneEmpty(d: string): void {
  try { if (!readdirSync(d).length) rmSync(d, { recursive: true, force: true }); } catch { /* 不在了 */ }
}

/** 丢弃：删这段时间新写的 drafts 图（inbox 不动），清表。 */
export function discardUnsaved(dir: string): void {
  const e = table.get(keyOf(dir));
  if (!e) return;
  const parents = new Set<string>();
  for (const rel of e.written) {
    const abs = draftAbs(dir, rel);
    if (!abs) continue;
    try { rmSync(abs, { force: true }); parents.add(dirname(abs)); } catch { /* 删不掉就留着 */ }
  }
  const drafts = resolve(dir, 'drafts');
  for (const p of parents) if (p !== drafts) pruneEmpty(p);
  table.delete(keyOf(dir));
}

export function discardAll(): void {
  for (const k of [...table.keys()]) discardUnsaved(k);
}

/** 包被删除：只清登记，不动文件。 */
export function forgetPending(dir: string): void { table.delete(keyOf(dir)); }

export function resetPending(): void { table.clear(); }
