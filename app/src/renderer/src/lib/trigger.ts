import { t } from './i18n';
/** 连线「触发」：spec 里仍是一个字符串，表单用「类型 + 名称」填，两者互相转换。 */
export type TriggerKind = 'button' | 'navbar' | 'row' | 'blur' | 'back' | 'custom';

export type RowPart = 'whole' | 'arrow';

export interface TriggerParts { kind: TriggerKind; name: string; rowPart?: RowPart }

export const TRIGGER_KINDS: { kind: TriggerKind; label: string; needsName: boolean; nameLabel: string; placeholder: string; missing: string }[] = [
  { kind: 'button', get label() { return t('点击按钮'); }, needsName: true, get nameLabel() { return t('按钮名'); }, get placeholder() { return t('按钮名，如 继续选择'); }, get missing() { return t('请填按钮名'); } },
  { kind: 'navbar', get label() { return t('导航栏按钮'); }, needsName: true, get nameLabel() { return t('按钮名'); }, get placeholder() { return t('按钮名，如 确定'); }, get missing() { return t('请填导航栏按钮名'); } },
  { kind: 'row', get label() { return t('点击行'); }, needsName: true, get nameLabel() { return t('行描述'); }, get placeholder() { return t('可空，如 叶子类别'); }, missing: '' },
  { kind: 'blur', get label() { return t('输入框失焦'); }, needsName: true, get nameLabel() { return t('输入框名'); }, get placeholder() { return t('输入框名，如 数量'); }, get missing() { return t('请填输入框名'); } },
  { kind: 'back', get label() { return t('返回 / 关闭'); }, needsName: false, nameLabel: '', placeholder: '', missing: '' },
  { kind: 'custom', get label() { return t('自定义'); }, needsName: true, get nameLabel() { return t('触发'); }, get placeholder() { return t('自由文本'); }, get missing() { return t('请填触发'); } },
];

export function triggerKindInfo(kind: TriggerKind) { return TRIGGER_KINDS.find((k) => k.kind === kind)!; }

/** 类型 + 名称 → spec 字符串；必填的名称为空时返回 ''（表示还没填完）。 */
export function formatTrigger(kind: TriggerKind, name: string, rowPart: RowPart = 'whole'): string {
  const n = name.trim();
  switch (kind) {
    case 'button': return n ? `「${n}」` : '';
    case 'navbar': return n ? `导航栏「${n}」` : '';
    case 'row': return rowPart === 'arrow' ? '行箭头' : n ? `点${n}` : '行点击';
    case 'blur': return n ? `${n}失焦` : '';
    case 'back': return '返回';
    case 'custom': return name;
  }
}

/** spec 字符串 → 类型 + 名称；认不出的一律「自定义」并保留原文（不改写）。 */
export function parseTrigger(trigger: string): TriggerParts {
  const s = trigger ?? '';
  const custom: TriggerParts = { kind: 'custom', name: s };
  if (s === '') return { kind: 'button', name: '' };
  let m: RegExpExecArray | null;
  let parts: TriggerParts | null = null;
  if (s === '行箭头') parts = { kind: 'row', rowPart: 'arrow', name: '' };
  else if (s === '返回') parts = { kind: 'back', name: '' };
  else if (s === '行点击') parts = { kind: 'row', name: '' };
  else if ((m = /^导航栏「([^「」]+)」$/.exec(s))) parts = { kind: 'navbar', name: m[1] };
  else if ((m = /^「([^「」]+)」$/.exec(s))) parts = { kind: 'button', name: m[1] };
  // 「…失焦」要排在「点…」前面：输入框名可能以「点」开头（如「点数失焦」）。
  // 格式本身有歧义：行描述以「失焦」结尾时（「点x失焦」）会认成失焦；字符串逐字不变，只是表单里归类不同。
  else if ((m = /^([^「」或+]+)失焦$/.exec(s))) parts = { kind: 'blur', name: m[1] };
  else if ((m = /^点(?!击)(.+)$/.exec(s))) parts = { kind: 'row', name: m[1] };
  // 保险：格式化回来必须逐字相同，否则当自定义
  if (parts && formatTrigger(parts.kind, parts.name, parts.rowPart) === s) return parts;
  return custom;
}
