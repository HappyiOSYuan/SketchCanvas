<script setup lang="ts">
import { computed, ref } from 'vue';
import { COMPONENTS, ON_VALUES } from '../../../../../spec-core/src/types';
import type { Screen } from '../../../shared/api';
import { confirmDefaultText, isDefaultText } from '../lib/specEdit';
import { appendField, clearField, editField, removeFieldAt } from '../store';
import Icon from './Icon.vue';

const props = defineProps<{ screen: Screen; variant?: boolean }>();
const id = computed(() => props.screen.id);
const open = ref(false);
defineExpose({ open: () => { open.value = true; } });

const RULES = ['integer', 'decimal', 'right_align', 'judge_on_blur', 'skip_same_value', 'single_select', 'multi_select'];
const STATE_KEYS = [['loading', '加载中'], ['empty', '空态'], ['error', '出错']] as const;
const ON_KEYS = [['back', '返回'], ['swipe', '侧滑'], ['close', '关闭'], ['confirm', '确定'], ['return_from_child', '子页返回本页']] as const;
const ON_NOTE: Record<string, string> = { keep: '保留当前数据', clear: '清空', writeback: '写回上一页', revoke: '调接口撤销', refresh: '重新请求', same_as_back: '同返回', 'n/a': '这一页没有这个动作' };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const doList = computed(() => (props.screen.prompts?.do ?? []).map(str));
const dontList = computed(() => (props.screen.prompts?.dont ?? []).map(str));
const messages = computed(() => (Array.isArray(props.screen.messages) ? props.screen.messages : []));
const inputs = computed(() => (Array.isArray(props.screen.inputs) ? props.screen.inputs : []));
const tests = computed(() => (Array.isArray(props.screen.tests) ? props.screen.tests.map(String) : []));
const st = computed(() => props.screen.states ?? {});
const onMap = computed(() => (props.screen.on ?? {}) as Record<string, unknown>);

/** on.* 的值：字符串「枚举」或「枚举: 说明」，也可能是 { 枚举: 说明 } 映射。 */
function splitOn(v: unknown): { head: string; note: string } {
  if (typeof v === 'string') {
    const m = /^([^:：]+)[:：]\s*(.*)$/.exec(v);
    return m ? { head: m[1].trim(), note: m[2] } : { head: v.trim(), note: '' };
  }
  if (v && typeof v === 'object') {
    const [k, val] = Object.entries(v as Record<string, unknown>)[0] ?? ['', ''];
    return { head: k, note: String(val ?? '') };
  }
  return { head: '', note: '' };
}
const joinOn = (head: string, note: string) => (note.trim() ? `${head}: ${note}` : head);
function setOn(key: string, head: string, note: string) {
  if (!head) { clearField(id.value, ['on', key], '返回行为'); return; }
  editField(id.value, ['on', key], joinOn(head, note), '返回行为');
}
const onEnums = (key: string) => (key === 'return_from_child' ? ['keep', 'refresh', 'writeback'] : ON_VALUES);

const emptyCount = computed(() => {
  let n = 0;
  if (!doList.value.length && !dontList.value.length) n++;
  if (!messages.value.length) n++;
  if (props.variant) return n;
  if (!STATE_KEYS.some(([k]) => st.value[k])) n++;
  if (!Object.keys(onMap.value).length) n++;
  if (!inputs.value.length) n++;
  if (!tests.value.length) n++;
  return n;
});
const unconfirmed = computed(() => props.variant ? 0 : STATE_KEYS.filter(([k]) => isDefaultText(st.value[k])).length);

const newDo = ref('');
const newDont = ref('');
const newTest = ref('');
function addDo() { const t = newDo.value.trim(); if (t) { appendField(id.value, ['prompts', 'do'], t, '提示词'); newDo.value = ''; } }
function addDont() { const t = newDont.value.trim(); if (t) { appendField(id.value, ['prompts', 'dont'], t, '提示词'); newDont.value = ''; } }
function addTest() { const t = newTest.value.trim(); if (t) { appendField(id.value, ['tests'], t, '测试'); newTest.value = ''; } }

function toggleRule(i: number, rule: string) {
  const cur = (inputs.value[i]?.rules ?? []).map(String);
  const next = cur.includes(rule) ? cur.filter((r) => r !== rule) : [...cur, rule];
  editField(id.value, ['inputs', i, 'rules'], next, '输入规则');
}
const freeRule = ref<Record<number, string>>({});
function addFree(i: number) {
  const t = (freeRule.value[i] ?? '').trim();
  if (!t) return;
  const cur = (inputs.value[i]?.rules ?? []).map(String);
  editField(id.value, ['inputs', i, 'rules'], [...cur, t], '输入规则');
  freeRule.value[i] = '';
}
</script>

<template>
  <div class="more">
    <button class="more-head" :aria-expanded="open" @click="open = !open">
      <Icon name="chevron-right" class="chev-r" :class="{ open }" />
      <b>更多</b><span class="lt">可选，写代码前再补</span>
      <span class="sp" />
      <span v-if="emptyCount" class="badge">还空 {{ emptyCount }} 项</span>
      <span v-else class="badge ok">都已填</span>
      <span v-if="unconfirmed" class="badge warn">{{ unconfirmed }} 项默认待确认</span>
    </button>
    <div v-if="!open" class="more-chips">
      <span class="chip" :class="{ on: doList.length || dontList.length }">提示词</span>
      <span class="chip" :class="{ on: messages.length }">提示文案</span>
      <template v-if="!variant">
        <span class="chip" :class="{ on: STATE_KEYS.some(([k]) => st[k]), def: unconfirmed }">状态</span>
        <span class="chip" :class="{ on: Object.keys(onMap).length }">返回行为</span>
        <span class="chip" :class="{ on: inputs.length }">输入规则</span>
        <span class="chip" :class="{ on: tests.length }">测试</span>
      </template>
    </div>

    <div v-if="open" class="more-body">
      <!-- prompts -->
      <div class="mg">
        <div class="mini-cap">提示词 <small>prompts</small></div>
        <div class="mg-sub">要做（do）</div>
        <div v-for="(t, i) in doList" :key="i" class="lrow">
          <input class="input" :value="t" @input="editField(id, ['prompts', 'do', i], ($event.target as HTMLInputElement).value, '提示词')" />
          <button class="btn sm" aria-label="删除" @click="removeFieldAt(id, ['prompts', 'do'], [i])"><Icon name="x" /></button>
        </div>
        <input v-model="newDo" class="input add" placeholder="加一条，回车确认" @keydown.enter.prevent="addDo" />
        <div class="mg-sub">不要做（dont）</div>
        <div v-for="(t, i) in dontList" :key="i" class="lrow">
          <input class="input" :value="t" @input="editField(id, ['prompts', 'dont', i], ($event.target as HTMLInputElement).value, '提示词')" />
          <button class="btn sm" aria-label="删除" @click="removeFieldAt(id, ['prompts', 'dont'], [i])"><Icon name="x" /></button>
        </div>
        <input v-model="newDont" class="input add" placeholder="加一条，回车确认" @keydown.enter.prevent="addDont" />
      </div>

      <!-- messages -->
      <div class="mg">
        <div class="mini-cap">提示文案 <small>messages</small></div>
        <div v-for="(m, i) in messages" :key="i" class="msg-row">
          <div class="lrow">
            <input class="input" :value="str(m.when)" placeholder="什么时候出现（如 page=AD76 且 passed=false）" @input="editField(id, ['messages', i, 'when'], ($event.target as HTMLInputElement).value, '提示文案')" />
            <select class="input comp" :value="m.component" @change="editField(id, ['messages', i, 'component'], ($event.target as HTMLSelectElement).value, '提示文案')">
              <option v-for="c in COMPONENTS" :key="c" :value="c">{{ c }}</option>
            </select>
            <button class="btn sm" aria-label="删除" @click="removeFieldAt(id, ['messages'], [i])"><Icon name="x" /></button>
          </div>
          <textarea class="input area" rows="2" :value="str(m.text)" placeholder="文案原文（可多行，保留 {变量}）" @input="editField(id, ['messages', i, 'text'], ($event.target as HTMLTextAreaElement).value, '提示文案')" />
        </div>
        <button class="btn sm" @click="appendField(id, ['messages'], { component: 'toast', text: '' }, '添加提示文案')"><Icon name="plus" />添加提示文案</button>
      </div>

      <!-- states -->
      <div v-if="!variant" class="mg">
        <div class="mini-cap">状态 <small>states</small></div>
        <div v-for="[k, label] in STATE_KEYS" :key="k" class="st-row">
          <span class="st-k">{{ label }}<small class="mono">{{ k }}</small></span>
          <div class="st-v" :class="{ def: isDefaultText(st[k]) }">
            <input class="input" :value="str(st[k])" placeholder="（未填）" @input="editField(id, ['states', k], ($event.target as HTMLInputElement).value, '状态')" />
            <button v-if="isDefaultText(st[k])" class="btn sm" @click="editField(id, ['states', k], confirmDefaultText(str(st[k])), '确认默认值')">确认</button>
            <span v-if="isDefaultText(st[k])" class="tag-default">未确认</span>
          </div>
        </div>
      </div>

      <!-- on -->
      <div v-if="!variant" class="mg">
        <div class="mini-cap">返回行为 <small>on</small></div>
        <div v-for="[k, label] in ON_KEYS" :key="k" class="on-row">
          <span class="st-k">{{ label }}<small class="mono">{{ k }}</small></span>
          <div class="on-v">
            <select class="input" :value="splitOn(onMap[k]).head" @change="setOn(k, ($event.target as HTMLSelectElement).value, splitOn(onMap[k]).note)">
              <option value="">（未填）</option>
              <option v-for="o in onEnums(k)" :key="o" :value="o">{{ o }} · {{ ON_NOTE[o] ?? '' }}</option>
              <option v-if="splitOn(onMap[k]).head && !onEnums(k).includes(splitOn(onMap[k]).head)" :value="splitOn(onMap[k]).head">{{ splitOn(onMap[k]).head }}（不在枚举内）</option>
            </select>
            <input class="input" :value="splitOn(onMap[k]).note" placeholder="说明（可空）" :disabled="!splitOn(onMap[k]).head" @input="setOn(k, splitOn(onMap[k]).head, ($event.target as HTMLInputElement).value)" />
          </div>
        </div>
      </div>

      <!-- inputs -->
      <div v-if="!variant" class="mg">
        <div class="mini-cap">输入规则 <small>inputs</small></div>
        <div v-for="(it, i) in inputs" :key="i" class="inp-row">
          <div class="lrow">
            <input class="input" :value="it.field" placeholder="输入项名称（如 申领数量）" @input="editField(id, ['inputs', i, 'field'], ($event.target as HTMLInputElement).value, '输入规则')" />
            <button class="btn sm" aria-label="删除" @click="removeFieldAt(id, ['inputs'], [i])"><Icon name="x" /></button>
          </div>
          <div class="chips">
            <button v-for="r in RULES" :key="r" class="chip btn-chip mono" :class="{ on: (it.rules ?? []).map(String).includes(r) }" @click="toggleRule(i, r)">{{ r }}</button>
            <button v-for="r in (it.rules ?? []).map(String).filter((x) => !RULES.includes(x))" :key="r" class="chip btn-chip on" :title="'点击移除'" @click="toggleRule(i, r)">{{ r }}<Icon name="x" /></button>
            <input v-model="freeRule[i]" class="input free" placeholder="自由文本规则，回车添加" @keydown.enter.prevent="addFree(i)" />
          </div>
        </div>
        <button class="btn sm" @click="appendField(id, ['inputs'], { field: '', rules: [] }, '添加输入项')"><Icon name="plus" />添加输入项</button>
      </div>

      <!-- tests -->
      <div v-if="!variant" class="mg">
        <div class="mini-cap">测试 <small>tests</small></div>
        <div v-for="(t, i) in tests" :key="i" class="lrow">
          <span class="no">{{ i + 1 }}</span>
          <input class="input mono" :value="t" placeholder="T05" @input="editField(id, ['tests', i], ($event.target as HTMLInputElement).value, '测试')" />
          <button class="btn sm" aria-label="删除" @click="removeFieldAt(id, ['tests'], [i])"><Icon name="x" /></button>
        </div>
        <input v-model="newTest" class="input add mono" placeholder="加一个测试编号（如 T05），回车确认" @keydown.enter.prevent="addTest" />
      </div>
    </div>
  </div>
</template>
