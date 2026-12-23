<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { ACTIONS, PRESENT_STYLES } from '../../../../../spec-core/src/types';
import type { Link } from '../../../shared/api';
import { deviationExtra, deviationText, withDeviationText } from '../lib/deviation';
import { formatTrigger, parseTrigger, TRIGGER_KINDS, triggerKindInfo, type RowPart, type TriggerKind } from '../lib/trigger';
import Icon from './Icon.vue';

const props = defineProps<{ modelValue: Link; targets: string[]; idPrefix?: string }>();
const emit = defineEmits<{ 'update:modelValue': [Link] }>();

const ACTION_HINT = computed<Record<string, string>>(() => ({
  push: t('推入新页'), present: t('弹出（模态）'), pop: t('返回上一页'), popTo: t('回到指定页'), dismiss: t('关闭当前弹出页'), stay: t('留在本页'), replace_root: t('替换根页'),
}));
const STYLE_HINT = computed<Record<string, string>>(() => ({ full_screen: t('全屏'), page_sheet: 'page sheet', form_sheet: 'form sheet', over_full_screen: t('全屏叠加') }));
const NO_TARGET = new Set(['stay', 'pop', 'dismiss']);

const l = computed(() => props.modelValue);
const needsTarget = computed(() => !NO_TARGET.has(l.value.action));
const passRows = ref<[string, string][]>(Object.entries(l.value.pass ?? {}).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]));
const devOpen = ref(l.value.deviation !== undefined);
const devText = computed(() => deviationText(l.value.deviation));
const devExtra = computed(() => deviationExtra(l.value.deviation));

function set(patch: Partial<Link>) { emit('update:modelValue', { ...l.value, ...patch }); }
function setPass(rows: [string, string][]) {
  passRows.value = rows;
  set({ pass: Object.fromEntries(rows.filter(([k]) => k.trim() !== '')) });
}
function setReturns(patch: { via?: string; data?: string }) { set({ returns: { ...(l.value.returns ?? {}), ...patch } }); }
function toggleDev(on: boolean) {
  devOpen.value = on;
  if (!on) { const { deviation: _d, ...rest } = l.value; void _d; emit('update:modelValue', rest as Link); }
}

const trig = ref(parseTrigger(l.value.trigger ?? ''));
const trigInfo = computed(() => triggerKindInfo(trig.value.kind));
const isArrow = computed(() => trig.value.kind === 'row' && trig.value.rowPart === 'arrow');
const showName = computed(() => trigInfo.value.needsName && !isArrow.value);
const trigMissing = computed(() => showName.value && trigInfo.value.missing !== '' && trig.value.name.trim() === '');
// 外部改了触发（撤销 / 换连线）时重新解析；自己写回的不动
watch(() => l.value.trigger, (v) => {
  if (formatTrigger(trig.value.kind, trig.value.name, trig.value.rowPart) !== (v ?? '')) trig.value = parseTrigger(v ?? '');
});
function setTrigKind(kind: TriggerKind) {
  const info = triggerKindInfo(kind);
  const name = kind === 'navbar' && trig.value.name.trim() === '' ? '确定' : info.needsName ? trig.value.name : '';
  trig.value = { kind, name, ...(kind === 'row' ? { rowPart: 'whole' as RowPart } : {}) };
  set({ trigger: formatTrigger(kind, name) });
  void nextTick(focusTrigger);
}
function setRowPart(rowPart: RowPart) {
  trig.value = { ...trig.value, rowPart };
  set({ trigger: formatTrigger('row', trig.value.name, rowPart) });
  void nextTick(focusTrigger);
}
function setTrigName(name: string) {
  trig.value = { ...trig.value, name };
  set({ trigger: formatTrigger(trig.value.kind, name, trig.value.rowPart) });
}
const kindSel = ref<HTMLSelectElement | null>(null);
const nameInp = ref<HTMLInputElement | null>(null);
const partSel = ref<HTMLSelectElement | null>(null);
function focusTrigger() { (nameInp.value ?? partSel.value ?? kindSel.value)?.focus(); }
// 新建连线（触发还是空的）时把焦点放到名称框，没有名称框就放下拉
onMounted(() => { if ((l.value.trigger ?? '') === '') void nextTick(focusTrigger); });
const id = (k: string) => `${props.idPrefix ?? 'lf'}-${k}`;
</script>

<template>
  <div class="lf">
    <div class="lf-row">
      <label :for="id('trigger')">{{ t('触发') }}</label>
      <div class="lf-col">
        <div class="lf-trig" :class="{ 'has-part': trig.kind === 'row' }">
          <select :id="id('trigger')" ref="kindSel" class="input" :value="trig.kind" :data-focus="showName || trig.kind === 'row' ? undefined : 'link-trigger'" @change="setTrigKind(($event.target as HTMLSelectElement).value as TriggerKind)">
            <option v-for="k in TRIGGER_KINDS" :key="k.kind" :value="k.kind">{{ k.label }}</option>
          </select>
          <select v-if="trig.kind === 'row'" ref="partSel" class="input" :aria-label="t('行部位')" :value="trig.rowPart ?? 'whole'" :data-focus="isArrow ? 'link-trigger' : undefined" @change="setRowPart(($event.target as HTMLSelectElement).value as RowPart)">
            <option value="whole">{{ t('整行') }}</option>
            <option value="arrow">{{ t('行右侧箭头') }}</option>
          </select>
          <input v-if="showName" ref="nameInp" class="input" :class="{ bad: trigMissing }" :value="trig.name" :placeholder="trigInfo.placeholder" :aria-label="trigInfo.nameLabel" data-focus="link-trigger" @input="setTrigName(($event.target as HTMLInputElement).value)" />
        </div>
        <div v-if="trigMissing" class="lf-hint bad">{{ trigInfo.missing }}</div>
      </div>
    </div>
    <div class="lf-row">
      <label :for="id('when')">{{ t('条件') }}<small>{{ t('可空') }}</small></label>
      <input :id="id('when')" class="input mono" :value="l.when ?? ''" placeholder="page=W39" data-focus="link-when" @input="set({ when: ($event.target as HTMLInputElement).value })" />
    </div>
    <div class="lf-row">
      <label :for="id('action')">{{ t('动作') }}</label>
      <select :id="id('action')" class="input" :value="l.action" @change="set({ action: ($event.target as HTMLSelectElement).value })">
        <option v-for="a in ACTIONS" :key="a" :value="a">{{ a }} · {{ ACTION_HINT[a] }}</option>
      </select>
    </div>
    <div v-if="l.action === 'present'" class="lf-row">
      <label :for="id('style')">{{ t('弹出样式') }}</label>
      <select :id="id('style')" class="input" :value="l.present_style ?? 'full_screen'" @change="set({ present_style: ($event.target as HTMLSelectElement).value })">
        <option v-for="a in PRESENT_STYLES" :key="a" :value="a">{{ a }} · {{ STYLE_HINT[a] }}</option>
      </select>
    </div>
    <div v-if="needsTarget" class="lf-row">
      <label :for="id('to')">{{ t('目标页') }}</label>
      <select :id="id('to')" class="input mono" :value="l.to ?? ''" data-focus="link-to" @change="set({ to: ($event.target as HTMLSelectElement).value })">
        <option value="" disabled>{{ t('选择目标页…') }}</option>
        <option v-for="id in targets" :key="id" :value="id">{{ id }}</option>
      </select>
    </div>
    <div class="lf-row top">
      <label>{{ t('传参') }}<small>pass</small></label>
      <div class="lf-col">
        <div v-for="(r, i) in passRows" :key="i" class="lf-pair">
          <input class="input mono" :value="r[0]" :placeholder="t('键')" @input="setPass(passRows.map((x, j) => (j === i ? [($event.target as HTMLInputElement).value, x[1]] : x)) as [string, string][])" />
          <input class="input" :value="r[1]" :placeholder="t('值从哪来')" @input="setPass(passRows.map((x, j) => (j === i ? [x[0], ($event.target as HTMLInputElement).value] : x)) as [string, string][])" />
          <button class="btn sm" :aria-label="t('删除这一项')" @click="setPass(passRows.filter((_, j) => j !== i))"><Icon name="x" /></button>
        </div>
        <button class="btn sm" @click="passRows = [...passRows, ['', '']]"><Icon name="plus" />{{ t('添加一项') }}</button>
      </div>
    </div>
    <div class="lf-row top">
      <label>{{ t('回传') }}<small>returns</small></label>
      <div class="lf-pair">
        <input class="input mono" :value="l.returns?.via ?? ''" :placeholder="t('通过（回调名）')" @input="setReturns({ via: ($event.target as HTMLInputElement).value })" />
        <input class="input" :value="l.returns?.data ?? ''" :placeholder="t('回传什么')" @input="setReturns({ data: ($event.target as HTMLInputElement).value })" />
      </div>
    </div>
    <div class="lf-row top">
      <label>{{ t('偏离') }}<small>deviation</small></label>
      <div class="lf-col">
        <label class="switch"><input type="checkbox" :checked="devOpen" @change="toggleDev(($event.target as HTMLInputElement).checked)" /><span>{{ t('这条连线偏离了接口文档 / 测试清单') }}</span></label>
        <template v-if="devOpen">
          <textarea class="input area" :class="{ bad: devText.trim() === '' }" rows="2" :value="devText" :placeholder="t('必填：偏离了什么、为什么、出处（谁几月几日定的）')" data-focus="deviation-reason" @input="set({ deviation: withDeviationText(l.deviation, ($event.target as HTMLTextAreaElement).value) })" />
          <div v-if="devExtra" class="lf-hint" :title="devExtra">{{ t('另有（原样保留）：{text}', { text: devExtra }) }}</div>
          <div v-if="devText.trim() === ''" class="lf-hint bad">{{ t('偏离必须写原因和出处（S13）') }}</div>
        </template>
      </div>
    </div>
  </div>
</template>
