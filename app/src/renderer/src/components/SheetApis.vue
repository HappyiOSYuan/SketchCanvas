<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, ref } from 'vue';
import { valuesOf } from '../../../../../spec-core/src/apidoc';
import { isPendingApi } from '../../../../../spec-core/src/types';
import type { ApiDoc, Screen } from '../../../shared/api';
import { whenFor } from '../lib/findings';
import { apisOf, declaredBranches, entryOf, screenPorts, suspectedBranches } from '../lib/branches';
import type { PortInfo } from '../lib/branches';
import { addPendingPatches, replacePendingPatches } from '../lib/apiPending';
import { addApisPatches, delPath, removeApiPatches, removeIndices, screenIndex, screenSet } from '../lib/specEdit';
import { commit, editField, links, openPopover, requestReveal, store } from '../store';
import ApiPicker from './ApiPicker.vue';
import Icon from './Icon.vue';

type Entry = ApiDoc['entries'][number];
const props = defineProps<{ screen: Screen }>();

const picking = ref(false);
/** 正在把第几条待文档接口换成文档里的接口（null = 没有） */
const replacing = ref<number | null>(null);
const manualOpen = ref<Record<number, boolean>>({});
const manualField = ref<Record<number, string>>({});
const sid = computed(() => props.screen.id);
const apis = computed(() => apisOf(props.screen));
const isEx = computed(() => !!props.screen.existing && typeof props.screen.existing === 'object');
const isNone = computed(() => props.screen.apis === 'none');
const ports = computed(() => screenPorts(props.screen, links.value, store.apiDoc));
const topName = (n: string) => n.split(/[[.]/)[0];
const lab = (ai: number) => `${sid.value}:${ai}`;

function pick(es: Entry[]) {
  picking.value = false;
  if (!es.length) return;
  commit(t('{id} 添加 {n} 个接口', { id: sid.value, n: es.length }), addApisPatches(store.spec, sid.value, es.map((e) => ({ ref: e.ref || undefined, endpoint: e.endpointName }))));
}
function pickPending(text: string) {
  picking.value = false;
  commit(t('{id} 添加待文档接口', { id: sid.value }), addPendingPatches(store.spec, sid.value, text));
}
function replacePicked(es: Entry[]) {
  const ai = replacing.value;
  replacing.value = null;
  if (ai === null || !es.length) return;
  commit(t('{id} 待文档接口换成文档里的接口', { id: sid.value }), replacePendingPatches(store.spec, sid.value, ai, es[0]));
}
const isPend = (api: (typeof apis.value)[number]) => isPendingApi(api);
/** 文档没到（没配 / 读不到）：接口的分支取值只能手填，和待文档接口一样 */
const noDoc = computed(() => !store.apiDoc);
const showBranch = (api: (typeof apis.value)[number]) => isPend(api) || noDoc.value || !!entryOf(store.apiDoc, api);
function noApis() { commit(t('{id} 本页没有接口', { id: sid.value }), screenSet(store.spec, sid.value, ['apis'], 'none')); }
function undoNone() { commit(t('{id} 改为选接口', { id: sid.value }), [{ op: 'delete', path: ['screens', screenIndex(store.spec, sid.value), 'apis'] }]); }
function remove(ai: number) { commit(t('{id} 移除接口', { id: sid.value }), removeApiPatches(store.spec, sid.value, ai)); }

function requiredParams(entry: Entry | undefined) {
  if (!entry || !entry.paramsKnown) return [];
  const seen = new Set<string>();
  const out: { name: string; type: string; desc: string }[] = [];
  for (const p of entry.params) {
    if (!p.required || !p.name) continue;
    const n = topName(p.name);
    if (seen.has(n)) continue;
    seen.add(n);
    out.push({ name: n, type: p.type, desc: p.desc });
  }
  return out;
}
function paramVal(ai: number, name: string): string {
  const p = apis.value[ai]?.params as Record<string, unknown> | undefined;
  const v = p?.[name];
  return v === undefined || v === null ? '' : String(v);
}
function setParam(ai: number, name: string, v: string) {
  const si = screenIndex(store.spec, sid.value);
  if (v.trim() === '') { commit(t('{id} 入参来源', { id: sid.value }), delPath(store.spec, ['screens', si, 'apis', ai, 'params', name]), { coalesce: `p:${lab(ai)}:${name}` }); return; }
  editField(sid.value, ['apis', ai, 'params', name], v, t('入参来源'));
}

// ---- 分支声明
type BranchItem = string | { field: string; values?: unknown[] };
const branchList = (ai: number): BranchItem[] => {
  const b = apis.value[ai]?.branches;
  return Array.isArray(b) ? (b as BranchItem[]) : [];
};
function writeBranches(ai: number, list: BranchItem[]) {
  const si = screenIndex(store.spec, sid.value);
  if (!list.length) commit(t('{id} 取消分支声明', { id: sid.value }), delPath(store.spec, ['screens', si, 'apis', ai, 'branches']));
  else commit(t('{id} 声明分支字段', { id: sid.value }), screenSet(store.spec, sid.value, ['apis', ai, 'branches'], list));
}
function declare(ai: number, field: string, hasDocValues: boolean) {
  const f = field.trim();
  if (!f || branchList(ai).some((b) => (typeof b === 'string' ? b : b.field) === f)) return;
  writeBranches(ai, [...branchList(ai), hasDocValues ? f : { field: f, values: [] }]);
}
function undeclare(ai: number, field: string) {
  writeBranches(ai, branchList(ai).filter((b) => (typeof b === 'string' ? b : b.field) !== field));
}
function setManualValues(ai: number, field: string, text: string) {
  const vals = text.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
  const next = branchList(ai).map((b) => ((typeof b === 'string' ? b : b.field) === field ? { field, values: vals } : b));
  commit(t('{id} 手填取值', { id: sid.value }), screenSet(store.spec, sid.value, ['apis', ai, 'branches'], next), { coalesce: `bv:${lab(ai)}:${field}` });
}

// ---- 取值网格
const portsOfApi = (ai: number, field: string) => ports.value.filter((p) => p.apiIndex === ai && p.field === field);
function connect(p: PortInfo) {
  const w = whenFor(p.field, p.value);
  openPopover({ kind: 'new', draft: { from: sid.value, trigger: '', when: w, action: 'push' }, fromPort: p.key });
  requestReveal([sid.value], true);
}
function openLink(p: PortInfo) {
  if (p.linkIndex === undefined) return;
  openPopover({ kind: 'edit', index: p.linkIndex });
  const l = links.value[p.linkIndex];
  requestReveal([sid.value, ...(typeof l?.to === 'string' ? [l.to] : [])], true);
}
function ignoreIdx(ai: number, p: PortInfo): number {
  const ig = (apis.value[ai]?.ignore ?? []) as { value: string; field?: string }[];
  return ig.findIndex((x) => (String(x.value) === p.value || String(x.value) === '*') && (!x.field || x.field === p.field));
}
function ignore(ai: number, p: PortInfo) {
  const multi = declaredBranches(apis.value[ai], store.apiDoc).length > 1;
  const item: Record<string, unknown> = { value: p.value };
  if (multi) item.field = p.field;
  item.reason = '';
  const cur = apis.value[ai]?.ignore;
  const si = screenIndex(store.spec, sid.value);
  const patches = Array.isArray(cur) ? [{ path: ['screens', si, 'apis', ai, 'ignore', cur.length], value: item }] : screenSet(store.spec, sid.value, ['apis', ai, 'ignore'], [item]);
  commit(t('{id} 忽略 {key}', { id: sid.value, key: p.key }), patches);
  store.ui.sheetFocus = 'ignore-reason';
  store.ui.focusTick++;
}
function unignore(ai: number, p: PortInfo) {
  const si = screenIndex(store.spec, sid.value);
  const i = ignoreIdx(ai, p);
  if (i >= 0) commit(t('{id} 取消忽略', { id: sid.value }), removeIndices(store.spec, ['screens', si, 'apis', ai, 'ignore'], [i]));
}
function setReason(ai: number, p: PortInfo, v: string) {
  const i = ignoreIdx(ai, p);
  if (i >= 0) editField(sid.value, ['apis', ai, 'ignore', i, 'reason'], v, t('忽略原因'));
}
const docHasValues = (api: (typeof apis.value)[number], field: string) => {
  const f = entryOf(store.apiDoc, api)?.fields.find((x) => x.name === field.trim());
  return !!f && valuesOf(f.desc).length > 0;
};
const reasonOf = (p: PortInfo) => p.reason ?? '';
const docFields = (entry: Entry | undefined) => (entry ? [...new Set(entry.fields.map((f) => f.name).filter((n) => n && !/[[.]/.test(n)))] : []);
</script>

<template>
  <div class="sheet-api">
    <div class="sec-head">
      <span class="sec-cap">{{ t('调用接口') }} <small>apis</small></span>
      <span class="sp" />
      <button class="btn sm" data-focus="api-pick" @click="picking = true"><Icon name="plus" />{{ apis.length ? t('再加接口') : t('选接口') }}</button>
    </div>

    <div v-if="isNone" class="api-none">
      {{ t('本页没有接口（') }}<span class="mono">apis: none</span>{{ t('）') }}
      <button class="btn sm" @click="undoNone">{{ t('改为选接口') }}</button>
    </div>
    <div v-else-if="!apis.length && isEx" class="api-none" data-test="api-ex-hint">{{ t('已有页面不用选接口；这次要改到接口时再选。') }}</div>
    <div v-else-if="!apis.length" class="api-empty">
      <span>{{ t('还没选接口。选一个，或明确这页不调接口。') }}</span>
      <button class="btn sm" @click="noApis">{{ t('本页没有接口') }}</button>
    </div>

    <div v-for="(api, ai) in apis" :key="ai" class="api-card" :class="{ pending: isPend(api) }" :data-pending="isPend(api) ? '1' : undefined">
      <div v-if="isPend(api)" class="api-top">
        <span class="tag pend">{{ t('接口待文档') }}</span>
        <b class="api-name" :title="String(api.pending)">{{ t('待文档：{text}', { text: String(api.pending) }) }}</b>
        <button v-if="store.apiDocState === 'ok'" class="btn sm" data-test="pend-replace" @click="replacing = ai"><Icon name="refresh-cw" />{{ t('换成文档里的接口') }}</button>
        <button class="btn sm" :aria-label="t('移除这个接口')" data-test="api-remove" @click="remove(ai)"><Icon name="trash-2" />{{ t('移除') }}</button>
      </div>
      <div v-else class="api-top">
        <span class="mono api-ref">{{ api.ref ? `#${api.ref}` : t('无编号') }}</span>
        <b class="api-name">{{ entryOf(store.apiDoc, api)?.title || api.endpoint }}</b>
        <button class="btn sm" :aria-label="t('移除这个接口')" data-test="api-remove" @click="remove(ai)"><Icon name="trash-2" />{{ t('移除') }}</button>
      </div>
      <div v-if="isPend(api)" class="pend-edit">
        <label>{{ t('用途') }}<input class="input" :value="String(api.pending ?? '')" :placeholder="t('这个接口用来做什么（例：保存便签）')" @input="editField(sid, ['apis', ai, 'pending'], ($event.target as HTMLInputElement).value, t('接口用途'))" /></label>
        <label>{{ t('何时调') }}<input class="input" :value="String(api.when ?? '')" :placeholder="t('例：点确定（可不填）')" @input="editField(sid, ['apis', ai, 'when'], ($event.target as HTMLInputElement).value, t('接口何时调'))" /></label>
        <div class="none-txt">{{ t('文档到了以后点「换成文档里的接口」，入参和返回字段再核对；骨架和界面可以先做。') }}</div>
      </div>
      <div v-else class="api-sub">
        <span class="mono">{{ api.endpoint }}</span>
        <template v-if="entryOf(store.apiDoc, api)">
          <span v-if="entryOf(store.apiDoc, api)!.methodKnown" class="derived">{{ entryOf(store.apiDoc, api)!.method }}<em>{{ t('文档识别') }}</em></span>
          <span v-else class="derived unk">{{ t('请求方式：文档未给出') }}</span>
        </template>
        <span v-else-if="noDoc" class="derived unk">{{ t('接口文档还没到：分支取值先手填') }}</span>
        <span v-else class="derived bad">{{ t('文档里找不到这个接口') }}</span>
      </div>

      <div v-if="entryOf(store.apiDoc, api)" class="api-params">
        <div class="mini-cap">{{ t('必填入参') }} <small>{{ t('来源可不填，写代码前补') }}</small></div>
        <div v-if="!entryOf(store.apiDoc, api)!.paramsKnown" class="derived unk wide">{{ t('入参表：文档未给出') }}</div>
        <div v-else-if="!requiredParams(entryOf(store.apiDoc, api)).length" class="none-txt">{{ t('文档里没有必填入参') }}</div>
        <div v-for="p in requiredParams(entryOf(store.apiDoc, api))" :key="p.name" class="prm">
          <span class="derived mono">{{ p.name }}<em>{{ t('文档识别') }}</em></span>
          <input class="input" :value="paramVal(ai, p.name)" :placeholder="t('值从哪来（写代码前补）')" :title="p.desc" @input="setParam(ai, p.name, ($event.target as HTMLInputElement).value)" />
        </div>
      </div>

      <div v-if="showBranch(api)" class="api-branch" data-focus="api-branches">
        <template v-for="s in suspectedBranches(api, store.apiDoc)" :key="s.field">
          <div class="suspect">
            <Icon name="triangle-alert" />
            <span>{{ t('疑似跳转字段：') }}<b class="mono">{{ s.field }}</b>{{ t('（文档列了 {n} 个取值）', { n: s.values.length }) }}</span>
            <label class="switch"><input type="checkbox" :checked="false" @change="declare(ai, s.field, s.values.length > 0)" /><span>{{ t('这个字段决定跳转') }}</span></label>
          </div>
        </template>

        <div v-for="b in declaredBranches(api, store.apiDoc)" :key="b.field" class="declared">
          <div class="suspect on">
            <Icon name="git-branch" />
            <span>{{ t('跳转字段：') }}<b class="mono">{{ b.field }}</b></span>
            <label class="switch"><input type="checkbox" checked @change="undeclare(ai, b.field)" /><span>{{ t('这个字段决定跳转') }}</span></label>
          </div>
          <div v-if="b.noValues || b.manual" class="manual-vals">
            <span class="mini-cap">{{ b.noValues ? t('文档没列出取值，手填（逗号分隔）') : t('手填取值（逗号分隔）') }}</span>
            <input class="input mono" :value="b.values.join(', ')" :placeholder="t('例如 1, 2, 3')" @input="setManualValues(ai, b.field, ($event.target as HTMLInputElement).value)" />
          </div>
          <div class="bgrid">
            <div v-for="p in portsOfApi(ai, b.field)" :key="p.key" class="bcell" :class="[p.state, { wide: p.state === 'ignored' }]">
              <span class="bv mono" :class="{ strike: p.state === 'ignored' }">{{ p.value }}</span>
              <template v-if="p.state === 'linked'">
                <button class="bst linked" :title="t('改这条连线')" @click="openLink(p)">{{ p.to ? `→ ${p.to}` : t('已连线') }}</button>
              </template>
              <template v-else-if="p.state === 'missing'">
                <span class="bst missing">{{ t('缺') }}</span>
                <button class="btn sm" @click="connect(p)"><Icon name="link-2" />{{ t('连线') }}</button>
                <button class="btn sm" @click="ignore(ai, p)">{{ t('忽略') }}</button>
              </template>
              <template v-else>
                <span class="bst ign">{{ t('已忽略') }}</span>
                <input class="input reason" :class="{ bad: !reasonOf(p).trim() }" :value="reasonOf(p)" data-focus="ignore-reason" :data-empty="reasonOf(p).trim() ? '0' : '1'" :placeholder="t('必填：为什么忽略、出处')" @input="setReason(ai, p, ($event.target as HTMLInputElement).value)" />
                <button class="btn sm" :aria-label="t('取消忽略')" @click="unignore(ai, p)"><Icon name="x" /></button>
              </template>
            </div>
          </div>
        </div>

        <div v-if="isPend(api) || !entryOf(store.apiDoc, api)" class="no-suspect small">
          <template v-if="!declaredBranches(api, store.apiDoc).length">{{ t('文档没到：要按返回字段跳转时，写字段名和它的取值') }}</template>
        </div>
        <div v-else-if="!suspectedBranches(api, store.apiDoc).length && !declaredBranches(api, store.apiDoc).length" class="no-suspect">
          {{ t('未识别到疑似跳转字段 · 本页跳转仅由按钮触发') }}
          <button class="lnk" @click="manualOpen[ai] = !manualOpen[ai]">{{ t('手动指定') }}</button>
        </div>
        <div v-else class="no-suspect small"><button class="lnk" @click="manualOpen[ai] = !manualOpen[ai]">{{ t('手动指定其他字段') }}</button></div>
        <div v-if="manualOpen[ai] || isPend(api) || !entryOf(store.apiDoc, api)" class="manual-pick">
          <input class="input mono" list="doc-fields" :value="manualField[ai] ?? ''" :placeholder="t('返回字段名')" @input="manualField[ai] = ($event.target as HTMLInputElement).value" />
          <datalist id="doc-fields"><option v-for="f in docFields(entryOf(store.apiDoc, api))" :key="f" :value="f" /></datalist>
          <button class="btn sm" :disabled="!(manualField[ai] ?? '').trim()" @click="declare(ai, manualField[ai] ?? '', docHasValues(api, manualField[ai] ?? ''))">{{ t('声明为跳转字段') }}</button>
        </div>
      </div>
    </div>
  </div>
  <ApiPicker v-if="picking" :screen-id="sid" @pick="pick" @pending="pickPending" @close="picking = false" />
  <ApiPicker v-if="replacing !== null" :screen-id="sid" single @pick="replacePicked" @close="replacing = null" />
</template>
