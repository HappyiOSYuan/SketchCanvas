import { t } from './i18n';
import type { ApiDocChange } from '../../../shared/api';

export interface ChangeGroup { key: string; title: string; tone: 'err' | 'warn'; items: ApiDocChange[] }

const GROUPS: { key: string; title: string; tone: 'err' | 'warn'; kinds: ApiDocChange['kind'][] }[] = [
  { key: 'gone', get title() { return t('消失 / 改了路径'); }, tone: 'err', kinds: ['removed', 'moved'] },
  { key: 'param', get title() { return t('新增必填入参'); }, tone: 'warn', kinds: ['param_required_added'] },
  { key: 'branch', get title() { return t('跳转取值变化'); }, tone: 'warn', kinds: ['branch_values_changed'] },
  { key: 'fields', get title() { return t('返回字段增减'); }, tone: 'warn', kinds: ['fields_changed'] },
];

/** 变化清单按类分组（空组不出）；红：消失 / 改路径，黄：其余。 */
export function groupChanges(changes: ApiDocChange[]): ChangeGroup[] {
  return GROUPS.map((g) => ({ key: g.key, title: g.title, tone: g.tone, items: changes.filter((c) => g.kinds.includes(c.kind)) })).filter((g) => g.items.length);
}

/** 一条变化的一句话：接口名 + 说明。 */
export function changeText(c: ApiDocChange): string {
  return c.kind === 'removed' ? t('{endpoint} 在新版里没有了', { endpoint: c.endpoint }) : c.kind === 'moved' ? `${c.endpoint} ${c.detail}` : t('{endpoint}：{detail}', { endpoint: c.endpoint, detail: c.detail });
}
