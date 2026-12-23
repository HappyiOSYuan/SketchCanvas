/** <userData>/settings.json：读不到或坏了当空对象；写回时保留不认识的键。 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { atomicWrite } from './atomic';

export function readSettings(file: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function writeSettings(file: string, patch: Record<string, unknown>): void {
  mkdirSync(dirname(file), { recursive: true });
  atomicWrite(file, JSON.stringify({ ...readSettings(file), ...patch }, null, 2));
}
