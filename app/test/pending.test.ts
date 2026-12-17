import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitSave, discardUnsaved, inboxDoneOf, markInboxDone, renameTracked, resetPending, writeTracked } from '../src/main/pending';

let dir: string;
const png = new Uint8Array([1, 2, 3]);
beforeEach(() => {
  resetPending();
  dir = mkdtempSync(join(tmpdir(), 'sa-pending-'));
  mkdirSync(join(dir, 'drafts', 'inbox'), { recursive: true });
  writeFileSync(join(dir, 'drafts', 'inbox', '01.png'), png);
  writeFileSync(join(dir, 'spec.yaml'), 'x');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('pending', () => {
  it('新文件登记，不保存时删掉，inbox 留着', () => {
    expect(writeTracked(dir, 'drafts/Page1.png', png)).toBe(true);
    expect(writeTracked(dir, 'drafts/overview/a.png', png)).toBe(true);
    markInboxDone(dir, '01.png');
    discardUnsaved(dir);
    expect(existsSync(join(dir, 'drafts', 'Page1.png'))).toBe(false);
    expect(existsSync(join(dir, 'drafts', 'overview'))).toBe(false);
    expect(existsSync(join(dir, 'drafts', 'inbox', '01.png'))).toBe(true);
    expect(existsSync(join(dir, 'spec.yaml'))).toBe(true);
    expect(inboxDoneOf(dir).size).toBe(0);
  });
  it('覆盖已有文件不登记', () => {
    writeFileSync(join(dir, 'drafts', 'old.png'), png);
    writeTracked(dir, 'drafts/old.png', new Uint8Array([9]));
    discardUnsaved(dir);
    expect(existsSync(join(dir, 'drafts', 'old.png'))).toBe(true);
  });
  it('改名后登记跟随', () => {
    writeTracked(dir, 'drafts/a.png', png);
    expect(renameTracked(dir, 'drafts/a.png', 'drafts/b.png')).toBe(true);
    discardUnsaved(dir);
    expect(existsSync(join(dir, 'drafts', 'b.png'))).toBe(false);
  });
  it('保存后删 inbox（含空目录），drafts 留着', () => {
    writeTracked(dir, 'drafts/Page1.png', png);
    markInboxDone(dir, '01.png');
    commitSave(dir);
    expect(existsSync(join(dir, 'drafts', 'inbox'))).toBe(false);
    expect(existsSync(join(dir, 'drafts', 'Page1.png'))).toBe(true);
    discardUnsaved(dir); // 表已清，不再删
    expect(existsSync(join(dir, 'drafts', 'Page1.png'))).toBe(true);
  });
  it('越界路径不写不登记不删', () => {
    expect(writeTracked(dir, '../evil.png', png)).toBe(false);
    expect(writeTracked(dir, 'drafts/../spec.yaml', png)).toBe(false);
    discardUnsaved(dir);
    expect(existsSync(join(dir, 'spec.yaml'))).toBe(true);
    expect(existsSync(join(dir, '..', 'evil.png'))).toBe(false);
  });
  it('非空目录不删', () => {
    writeFileSync(join(dir, 'drafts', 'notes.keep'), 'k');
    mkdirSync(join(dir, 'drafts', 'notes'));
    writeFileSync(join(dir, 'drafts', 'notes', 'old.png'), png);
    writeTracked(dir, 'drafts/notes/new.png', png);
    discardUnsaved(dir);
    expect(existsSync(join(dir, 'drafts', 'notes', 'old.png'))).toBe(true);
    expect(existsSync(join(dir, 'drafts', 'notes', 'new.png'))).toBe(false);
  });
});
