<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ACTIONS, COMPONENTS } from '../../../../../spec-core/src/types';
import type { Flow } from '../../../shared/api';
import { appendPath, editPath, editPathList, editPathText, removePathAt, screenIds, store } from '../store';
import Icon from './Icon.vue';

const closeBtn = ref<HTMLButtonElement | null>(null);
onMounted(() => closeBtn.value?.focus());

const flows = computed<Flow[]>(() => (Array.isArray(store.spec.flows) ? store.spec.flows.filter((f) => f && typeof f === 'object') : []));
const decisions = computed(() => (Array.isArray(store.spec.decisions) ? store.spec.decisions : []));
const cur = ref(0);
const fi = computed(() => Math.min(cur.value, Math.max(0, flows.value.length - 1)));
const flow = computed<Flow | undefined>(() => flows.value[fi.value]);
const base = computed(() => ['flows', fi.value] as (string | number)[]);
const newFlow = ref<{ id: string; name: string } | null>(null);
const endpoints = computed(() => [...new Set((store.apiDoc?.entries ?? []).map((e) => e.endpointName))]);

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
const listText = (v: unknown) => arr<unknown>(v).map(String).join('、');
const states = computed(() => arr<{ key?: string; start?: string; show_on?: string; rule?: string }>(flow.value?.state));
const interrupts = computed(() => arr<NonNullable<Flow['interrupts']>[number]>(flow.value?.interrupts));
const exits = computed(() => arr<{ trigger?: string; api?: string }>(flow.value?.exit));
const members = computed(() => arr<string>(flow.value?.screens));
const addable = computed(() => screenIds.value.filter((id) => !members.value.includes(id)));

const lab = (t: string) => `流程 ${flow.value?.id ?? ''} ${t}`;
const text = (path: (string | number)[], t: string, req = false) => (e: Event) => editPathText(lab(t), path, (e.target as HTMLInputElement).value, { keepEmpty: req });
function addMember(id: string) { if (id) editPath(lab('加页面'), [...base.value, 'screens'], [...members.value, id]); }
function dropMember(id: string) { editPath(lab('去掉页面'), [...base.value, 'screens'], members.value.filter((x) => x !== id)); }
function addFlow() {
  const n = newFlow.value;
  if (!n || !/^[A-Za-z][A-Za-z0-9_]*$/.test(n.id.trim()) || flows.value.some((f) => f.id === n.id.trim())) return;
  appendPath('新建流程', ['flows'], { id: n.id.trim(), ...(n.name.trim() ? { name: n.name.trim() } : {}), screens: [] });
  cur.value = flows.value.length;
  newFlow.value = null;
}
const flowIdOk = computed(() => !!newFlow.value && /^[A-Za-z][A-Za-z0-9_]*$/.test(newFlow.value.id.trim()) && !flows.value.some((f) => f.id === newFlow.value!.id.trim()));
</script>

<template>
  <div class="bigwin-mask" @click.self="store.ui.dialog = null">
    <section class="bigwin" role="dialog" aria-label="流程与决策">
      <header class="bw-head">
        <span class="bw-title"><Icon name="workflow" />流程与决策</span>
        <span class="tag">可选 · AI 会在写代码前问你、验收前自己补</span>
        <span class="tag">{{ flows.length }} 个共享流程</span>
        <span class="tag">{{ decisions.length }} 条决策记录</span>
        <span class="sp" />
        <button class="btn" @click="newFlow = { id: '', name: '' }"><Icon name="plus" />新建流程</button>
        <button ref="closeBtn" class="btn sm" aria-label="关闭" @click="store.ui.dialog = null"><Icon name="x" /></button>
      </header>

      <div class="bw-main flows">
        <div class="bw-col left fl">
          <div v-if="newFlow" class="fl-new">
            <input v-model="newFlow.id" class="input mono" placeholder="流程 id，如 draft" />
            <input v-model="newFlow.name" class="input" placeholder="流程名称（可空）" />
            <button class="btn primary" :disabled="!flowIdOk" @click="addFlow">添加</button>
            <button class="btn" @click="newFlow = null">取消</button>
          </div>
          <div v-if="flows.length > 1" class="fl-tabs">
            <button v-for="(f, i) in flows" :key="f.id" :class="{ on: i === fi }" @click="cur = i">{{ f.name || f.id }}</button>
          </div>
          <div v-if="!flow" class="bw-empty">这个模块还没有流程。流程用来写「几个页面共用的状态、中断和退出清理」，没有就不用建。</div>
          <template v-else>
            <div class="fl-head">
              <input class="input name" :value="str(flow.name)" placeholder="流程名称" @input="text([...base, 'name'], '名称')($event)" />
              <span class="tag mono">id: {{ flow.id }}</span>
            </div>

            <div class="fl-sec">
              <div class="bw-cap"><span>覆盖页面 <span class="mono lt">screens · {{ members.length }} 页</span></span>
                <select class="input mini" :value="''" aria-label="加入页面" @change="addMember(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
                  <option value="" disabled>加入页面…</option>
                  <option v-for="id in addable" :key="id" :value="id">{{ id }}</option>
                </select>
              </div>
              <div class="chips">
                <span v-for="id in members" :key="id" class="tag mono">{{ id }}<button aria-label="移出" @click="dropMember(id)"><Icon name="x" /></button></span>
                <span v-if="!members.length" class="lt">还没有页面</span>
              </div>
            </div>

            <div class="fl-sec">
              <div class="bw-cap"><span>共享状态 <span class="mono lt">state · {{ states.length }} 项</span></span>
                <button class="btn sm" @click="appendPath(lab('加状态'), [...base, 'state'], { key: '', start: '', show_on: '' })"><Icon name="plus" />新增状态</button></div>
              <div v-for="(s, i) in states" :key="i" class="fl-card">
                <div class="fl-row"><label>名称 <small>key</small></label><input class="input mono" :class="{ bad: !str(s.key).trim() }" :value="str(s.key)" placeholder="如 countdown" @input="text([...base, 'state', i, 'key'], '状态名', true)($event)" /><button class="btn sm" aria-label="删除这个状态" @click="removePathAt(lab('删状态'), [...base, 'state'], i)"><Icon name="trash-2" /></button></div>
                <div class="fl-row"><label>从哪开始 <small>start</small></label><input class="input" :class="{ bad: !str(s.start).trim() }" :value="str(s.start)" placeholder="必填：什么时候开始 / 谁产生" @input="text([...base, 'state', i, 'start'], '状态起点', true)($event)" /></div>
                <div class="fl-row"><label>哪里显示 <small>show_on</small></label><input class="input" :class="{ bad: !str(s.show_on).trim() }" :value="str(s.show_on)" placeholder="必填：哪些页面 / 位置用到" @input="text([...base, 'state', i, 'show_on'], '状态显示处', true)($event)" /></div>
                <div class="fl-row"><label>规则 <small>rule</small></label><input class="input" :value="str(s.rule)" placeholder="可空" @input="text([...base, 'state', i, 'rule'], '状态规则')($event)" /></div>
              </div>
              <div v-if="!states.length" class="lt pad">没有共享状态</div>
            </div>

            <div class="fl-sec">
              <div class="bw-cap"><span>中断 <span class="mono lt">interrupts · {{ interrupts.length }} 项</span></span>
                <button class="btn sm" @click="appendPath(lab('加中断'), [...base, 'interrupts'], { id: '', when: '', then: { action: 'popTo' } })"><Icon name="plus" />新增中断</button></div>
              <div v-for="(it, i) in interrupts" :key="i" class="fl-card">
                <div class="fl-row"><label>编号 <small>id</small></label><input class="input mono" :value="str(it.id)" placeholder="如 timeout" @input="text([...base, 'interrupts', i, 'id'], '中断编号', true)($event)" /><button class="btn sm" aria-label="删除这个中断" @click="removePathAt(lab('删中断'), [...base, 'interrupts'], i)"><Icon name="trash-2" /></button></div>
                <div class="fl-row"><label>什么时候 <small>when</small></label><input class="input" :value="str(it.when)" placeholder="触发条件" @input="text([...base, 'interrupts', i, 'when'], '中断条件')($event)" /></div>
                <div class="fl-row top"><label>提示 <small>message</small></label>
                  <div class="fl-col">
                    <select class="input" :value="str(it.message?.component)" @change="editPath(lab('中断提示'), [...base, 'interrupts', i, 'message', 'component'], ($event.target as HTMLSelectElement).value)">
                      <option value="" disabled>提示样式…</option><option v-for="c in COMPONENTS" :key="c" :value="c">{{ c }}</option>
                    </select>
                    <textarea class="input area" rows="2" :value="str(it.message?.text)" placeholder="提示原文（可多行）" @input="text([...base, 'interrupts', i, 'message', 'text'], '中断提示')($event)" />
                  </div>
                </div>
                <div class="fl-row"><label>然后 <small>then</small></label>
                  <div class="fl-pair">
                    <select class="input" :class="{ bad: !str(it.then?.action) }" :value="str(it.then?.action)" @change="editPath(lab('中断动作'), [...base, 'interrupts', i, 'then', 'action'], ($event.target as HTMLSelectElement).value)">
                      <option value="" disabled>动作…</option><option v-for="a in ACTIONS" :key="a" :value="a">{{ a }}</option>
                    </select>
                    <select class="input mono" :value="str(it.then?.to)" @change="editPath(lab('中断去向'), [...base, 'interrupts', i, 'then', 'to'], ($event.target as HTMLSelectElement).value)">
                      <option value="">（不指定页面）</option><option v-for="id in screenIds" :key="id" :value="id">{{ id }}</option>
                    </select>
                  </div>
                </div>
                <div class="fl-row"><label>时机 <small>after</small></label><input class="input" :value="str(it.then?.after)" placeholder="可空，如 提示消失后" @input="text([...base, 'interrupts', i, 'then', 'after'], '中断时机')($event)" /></div>
                <div class="fl-row"><label>清空 <small>clear</small></label><input class="input" :value="listText(it.then?.clear)" placeholder="用「、」或逗号隔开" @input="editPathList(lab('中断清空'), [...base, 'interrupts', i, 'then', 'clear'], ($event.target as HTMLInputElement).value)" /></div>
                <div class="fl-row"><label>保留 <small>keep</small></label><input class="input" :value="listText(it.then?.keep)" placeholder="用「、」或逗号隔开" @input="editPathList(lab('中断保留'), [...base, 'interrupts', i, 'then', 'keep'], ($event.target as HTMLInputElement).value)" /></div>
              </div>
              <div v-if="!interrupts.length" class="lt pad">没有中断</div>
            </div>

            <div class="fl-sec">
              <div class="bw-cap"><span>退出清理 <span class="mono lt">exit · {{ exits.length }} 项</span></span>
                <button class="btn sm" @click="appendPath(lab('加退出'), [...base, 'exit'], { trigger: '', api: '' })"><Icon name="plus" />新增退出</button></div>
              <div v-for="(x, i) in exits" :key="i" class="fl-card">
                <div class="fl-row"><label>触发 <small>trigger</small></label><input class="input" :value="str(x.trigger)" placeholder="如 MainInput 返回或 X" @input="text([...base, 'exit', i, 'trigger'], '退出触发', true)($event)" /><button class="btn sm" aria-label="删除这个退出" @click="removePathAt(lab('删退出'), [...base, 'exit'], i)"><Icon name="trash-2" /></button></div>
                <div class="fl-row"><label>接口 <small>api</small></label><input class="input mono" list="fl-eps" :value="str(x.api)" placeholder="退出时调的接口" @input="text([...base, 'exit', i, 'api'], '退出接口')($event)" /></div>
              </div>
              <datalist id="fl-eps"><option v-for="e in endpoints" :key="e" :value="e" /></datalist>
              <div v-if="!exits.length" class="lt pad">没有退出清理</div>
            </div>
            <div class="fl-foot"><button class="btn sm danger" @click="removePathAt(lab('删除流程'), ['flows'], fi)"><Icon name="trash-2" />删除这个流程</button></div>
          </template>
        </div>

        <div class="bw-col right deci">
          <div class="bw-cap"><span>决策记录 <span class="mono lt">decisions · {{ decisions.length }} 条</span></span></div>
          <div class="lt note">偏离接口文档 / 测试清单或口径变更的决定，完成后写进 trunk MEMORY。这里只读，要改请用文本编辑器打开 spec.yaml。</div>
          <div class="bw-table">
            <div class="tr th"><span class="c-ab">主题 <small>about</small></span><span class="c-tx">决定内容 <small>text</small></span><span class="c-so">来源 <small>source</small></span></div>
            <div class="bw-scroll">
              <div v-if="!decisions.length" class="bw-empty small">还没有决策记录</div>
              <div v-for="(d, i) in decisions" :key="i" class="tr">
                <span class="c-ab"><span class="tag mono" :title="str(d.about)">{{ str(d.about) || '—' }}</span></span>
                <span class="c-tx full" :title="str(d.text)">{{ str(d.text) }}</span>
                <span class="c-so" :title="str(d.source)">{{ str(d.source) || '—' }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
