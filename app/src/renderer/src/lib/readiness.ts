import type { Finding, GateChecks } from '../../../shared/api';

export interface ReadinessGroup { screen: string | null; items: Finding[] }
export interface Readiness {
  designErrors: number;
  designWarns: number;
  /** 写代码前（code 门）比设计门多出的 error 数 */
  codeExtra: number;
  /** 验收前（accept 门）比 code 门多出的 error 数 */
  acceptExtra: number;
  groups: ReadinessGroup[];
}

const count = (fs: Finding[], level: Finding['level']) => fs.filter((f) => f.level === level).length;

export function summarizeReadiness(checks: GateChecks, screenOrder: string[]): Readiness {
  const d = checks.design;
  const eD = count(d, 'error');
  const eC = count(checks.code, 'error');
  const eA = count(checks.accept, 'error');
  const shown = d.filter((f) => f.level === 'error' || f.level === 'warn');
  const groups: ReadinessGroup[] = [];
  const mod = shown.filter((f) => !f.screen);
  if (mod.length) groups.push({ screen: null, items: sortItems(mod) });
  const seen = new Set<string>();
  for (const id of [...screenOrder, ...shown.map((f) => f.screen ?? '')]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const items = shown.filter((f) => f.screen === id);
    if (items.length) groups.push({ screen: id, items: sortItems(items) });
  }
  return { designErrors: eD, designWarns: count(d, 'warn'), codeExtra: Math.max(0, eC - eD), acceptExtra: Math.max(0, eA - eC), groups };
}

/** error 在前、warn 在后，同级保持原顺序。 */
function sortItems(fs: Finding[]): Finding[] {
  return [...fs.filter((f) => f.level === 'error'), ...fs.filter((f) => f.level === 'warn')];
}
