/** 应用自带的检查工具：子命令和参数同 spec-core 的命令行，没给 spec 时用需求包里的那一份。 */
import { join, resolve } from 'node:path';
import { runCheck, runEscapes, runPlan } from '../../../spec-core/src/commands';

/** 带值的参数：它们的值不算位置参数 */
const VALUED: Record<string, string[]> = { check: ['--gate', '--out'], plan: ['--out-dir'], escapes: [] };

export function runTool([sub, ...args]: string[], pkgDir: string): number {
  if (!Object.hasOwn(VALUED, sub ?? '')) {
    process.stderr.write('用法：tool check|plan|escapes [参数]\n');
    return 2;
  }
  const hasPath = args.some((a, i) => !a.startsWith('--') && !(i > 0 && VALUED[sub].includes(args[i - 1])));
  const pkg = resolve(pkgDir);
  const full = hasPath ? args : [...args, sub === 'escapes' ? pkg : join(pkg, 'spec.yaml')];
  if (sub === 'check') return runCheck(full);
  if (sub === 'plan') return runPlan(full, { portable: true });
  return runEscapes(full);
}
