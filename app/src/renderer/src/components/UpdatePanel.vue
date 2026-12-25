<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../lib/i18n';
import { checkNow, downloadUpdate, openReleasePage, pillKind, restartToUpdate, skipVersion, updateUi, updateVersion } from '../lib/updater';
import { fmtDay, fmtMb } from '../lib/updateFmt';
import Icon from './Icon.vue';
import MdView from './MdView.vue';
import '../styles/updater.css';

/** 更新说明面板：顶栏胶囊下面弹出，非模态（点外面、Esc、关闭按钮都关）。 */
const root = ref<HTMLElement | null>(null);
const open = computed(() => updateUi.panelOpen && !!pillKind.value);
const rel = computed(() => updateUi.snap.release);
const err = computed(() => (updateUi.snap.state.kind === 'error' ? updateUi.snap.state : null));
const dl = computed(() => (updateUi.snap.state.kind === 'downloading' ? updateUi.snap.state : null));
const sub = computed(() => {
  const current = updateUi.snap.current;
  const date = fmtDay(rel.value?.date ?? '');
  return date ? t('{date}发布，当前是 {current}', { date, current }) : t('当前是 {current}', { current });
});

const errView = computed(() => {
  const e = err.value;
  if (!e) return null;
  if (e.errorKind === 'location') {
    if (e.reason === 'win-setup') return { title: t('这一份 Sketch Canvas 不是用安装包装的'), text: t('自动更新只支持用安装包装好的 Sketch Canvas。请到发布页下载安装包装一次，以后就能自动更新。'), path: e.path, retry: false };
    if (e.reason === 'win-dir') return { title: t('Sketch Canvas 所在的文件夹不能写入'), text: t('自动更新要改写 Sketch Canvas 的安装文件夹。请到发布页下载安装包，装到你自己能写入的位置，以后就能自动更新。'), path: e.path, retry: false };
    return e.reason === 'dmg'
      ? { title: t('Sketch Canvas 正在从磁盘映像里运行'), text: t('磁盘映像是只读的，没法替换。把 Sketch Canvas 拖进「应用程序」文件夹，从那里打开，以后就能自动更新。'), path: e.path, retry: false }
      : { title: t('Sketch Canvas 所在的文件夹不能写入'), text: t('自动更新要把旧的 Sketch Canvas 换掉。把它移到「应用程序」文件夹后再打开，以后就能自动更新；这次可以先手动下载安装。'), path: e.path, retry: false };
  }
  if (e.errorKind === 'nopackage') return { title: e.message, text: t('请点「下载安装包」到发布页手动下载安装。'), retry: false };
  if (e.errorKind === 'network') {
    const title = e.phase === 'check' ? t('连不上 GitHub，没能检查更新') : t('连不上 GitHub，新版本没下载成功');
    return { title, text: e.message, retry: true };
  }
  if (e.errorKind === 'verify') return { title: t('安装包校验不通过，已删除'), text: e.message, retry: true };
  return { title: t('更新没有完成'), text: e.message, retry: true };
});

const close = () => { updateUi.panelOpen = false; };
function skip() {
  if (updateVersion.value) void skipVersion(updateVersion.value);
  close();
}
function retry() {
  if (err.value?.phase === 'check') void checkNow();
  else void downloadUpdate();
}

function onDown(e: MouseEvent) {
  const el = e.target as HTMLElement;
  if (open.value && !root.value?.contains(el) && !el.closest('[data-au-pill]')) close();
}
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !open.value || updateUi.settingsOpen) return;
  e.stopPropagation();
  close();
  document.querySelector<HTMLElement>('[data-au-pill]')?.focus();
}
watch(open, async (v) => {
  if (!v) return;
  await nextTick();
  // 焦点只给面板本身，不给按钮：正在打字时按回车不能触发下载或重启
  root.value?.focus();
}, { immediate: true });
onMounted(() => {
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('keydown', onKey, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDown, true);
  document.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <Transition name="menu-pop">
    <div v-if="open" ref="root" class="au-pan" role="dialog" tabindex="-1" :aria-label="t('Sketch Canvas {v} 更新说明', { v: updateVersion })" @keydown.stop>
      <div class="au-hd">
        <div class="au-ht">
          <h3>Sketch Canvas <span class="mono">{{ updateVersion }}</span></h3>
          <p>{{ sub }}</p>
        </div>
        <button type="button" class="btn sm au-x" :title="t('关闭')" :aria-label="t('关闭')" @click="close"><Icon name="x" /></button>
      </div>

      <div v-if="errView" class="au-err">
        <div class="au-et"><Icon name="circle-alert" />{{ errView.title }}</div>
        <p>{{ errView.text }}</p>
        <span v-if="errView.path" class="au-path">{{ errView.path }}</span>
      </div>

      <div v-if="rel?.notes" class="au-md"><MdView :source="rel.notes" /></div>

      <div class="au-ft">
        <template v-if="pillKind === 'avail'">
          <p class="au-hint">{{ rel?.size ? t('安装包 {size}，在后台下载，不影响手上的工作。', { size: fmtMb(rel.size) }) : t('在后台下载，不影响手上的工作。') }}</p>
          <div class="au-btns">
            <button type="button" class="lnk" @click="skip">{{ t('跳过这个版本') }}</button><span class="sp" />
            <button type="button" class="btn" @click="close">{{ t('稍后') }}</button>
            <button type="button" class="btn primary" @click="downloadUpdate"><Icon name="download" />{{ t('下载更新') }}</button>
          </div>
        </template>
        <template v-else-if="pillKind === 'dl'">
          <div class="au-prog">
            <div class="au-pl"><b>{{ t('正在下载') }}</b><span class="mono">{{ dl ? `${fmtMb(dl.bytes)} / ${fmtMb(dl.total)}` : '' }}</span></div>
            <div class="au-pb"><i :style="{ width: (dl?.percent ?? 0) + '%' }" /></div>
            <p class="au-hint">{{ t('可以继续工作，下载好后会提示重启。') }}</p>
          </div>
          <div class="au-btns">
            <button type="button" class="lnk" @click="skip">{{ t('跳过这个版本') }}</button><span class="sp" />
            <button type="button" class="btn" @click="close">{{ t('稍后') }}</button>
            <button type="button" class="btn primary" disabled><Icon name="refresh-cw" />{{ t('重启并更新') }}</button>
          </div>
        </template>
        <template v-else-if="pillKind === 'ready'">
          <p class="au-hint">{{ t('Sketch Canvas 会关闭，换成新版本后自动重新打开。') }}<template v-if="updateUi.snap.prefs.installOnQuit">{{ t('不着急的话，下次退出时也会自动装好。') }}</template></p>
          <p v-if="updateUi.installError" class="au-hint au-bad">{{ updateUi.installError }}</p>
          <div class="au-btns">
            <button type="button" class="lnk" @click="skip">{{ t('跳过这个版本') }}</button><span class="sp" />
            <button type="button" class="btn" @click="close">{{ t('稍后') }}</button>
            <button type="button" class="btn primary" @click="restartToUpdate"><Icon name="refresh-cw" />{{ t('重启并更新') }}</button>
          </div>
        </template>
        <div v-else class="au-btns">
          <button v-if="updateVersion" type="button" class="lnk" @click="skip">{{ t('跳过这个版本') }}</button><span class="sp" />
          <button type="button" :class="['btn', { primary: !errView?.retry }]" :title="t('在浏览器里打开 GitHub 发布页')" @click="openReleasePage"><Icon name="external-link" />{{ t('下载安装包') }}</button>
          <button v-if="errView?.retry" type="button" class="btn primary" @click="retry"><Icon name="refresh-cw" />{{ t('重试') }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>
