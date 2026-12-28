<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../lib/i18n';
import { checkNow, setUpdatePrefs, updateUi, updateVersion } from '../lib/updater';
import { fmtLastCheck } from '../lib/updateFmt';
import Icon from './Icon.vue';
import ActionBtn from './ActionBtn.vue';

/** 设置里的「应用更新」：当前版本、检查更新、自动检查、有新版本时、退出时自动安装。 */
const prefs = computed(() => updateUi.snap.prefs);
const onOff = computed(() => [{ value: true, label: t('开') }, { value: false, label: t('关') }]);
const dlOptions = computed(() => [{ value: true, label: t('自动下载') }, { value: false, label: t('只提醒') }]);
const lastText = computed(() => {
  if (updateUi.manualChecking) return t('正在连接 GitHub…');
  return updateUi.snap.lastCheckedAt ? t('上次检查：{when}', { when: fmtLastCheck(updateUi.snap.lastCheckedAt) }) : t('还没有检查过');
});

/** 版本行下面的一行结果 */
const result = computed<{ kind: 'ok' | 'info' | 'err'; text: string; link?: string; unskip?: boolean } | null>(() => {
  if (updateUi.manualChecking || !updateUi.snap.enabled) return null;
  const s = updateUi.snap.state;
  const v = updateVersion.value;
  const skipped = prefs.value.skippedVersion;
  const link = t('更新说明');
  if (s.kind === 'ready') return { kind: 'info', text: t('新版本 {v} 已下载好', { v }), link };
  if (s.kind === 'downloading') return { kind: 'info', text: t('发现新版本 {v}，正在后台下载', { v }), link };
  if (s.kind === 'available' && v !== skipped) return { kind: 'info', text: t('发现新版本 {v}', { v }), link: t('查看并下载') };
  if (s.kind === 'error') return { kind: 'err', text: s.message, link: t('查看详情') };
  if (skipped && updateUi.snap.release?.version === skipped) return { kind: 'info', text: t('已跳过 {v}，有更新的版本时再提醒', { v: skipped }), link: t('撤销跳过'), unskip: true };
  if (s.kind === 'up-to-date' && updateUi.checkedByHand) return { kind: 'ok', text: t('已是最新版本') };
  return null;
});

async function follow() {
  if (result.value?.unskip) {
    await setUpdatePrefs({ skippedVersion: '' });
    await checkNow();
    return;
  }
  updateUi.settingsOpen = false;
  updateUi.panelOpen = true;
}
</script>

<template>
  <section class="set-group">
    <h3>{{ t('应用更新') }}</h3>
    <div class="set-row">
      <div>
        <div class="set-l">Sketch Canvas <span class="mono">{{ updateUi.snap.current }}</span></div>
        <div class="set-sub">{{ lastText }}</div>
      </div>
      <ActionBtn class="sm" icon="refresh-cw" :busy="updateUi.manualChecking" :disabled="!updateUi.snap.enabled" :title="updateUi.snap.enabled ? undefined : t('开发版本不检查更新')" :run="checkNow">
        {{ updateUi.manualChecking ? t('正在检查…') : t('检查更新') }}
      </ActionBtn>
    </div>
    <div v-if="result" :class="['set-result', result.kind]" role="status">
      <Icon :name="result.kind === 'ok' ? 'circle-check' : result.kind === 'err' ? 'circle-alert' : 'download'" />
      <span>{{ result.text }}</span>
      <button v-if="result.link" type="button" class="lnk" @click="follow">{{ result.link }}</button>
    </div>
    <div class="set-row">
      <div>
        <div class="set-l">{{ t('自动检查更新') }}</div>
        <div class="set-sub">{{ t('启动时检查一次，之后每 6 小时检查一次 GitHub 上的新版本') }}</div>
      </div>
      <div class="set-seg" role="radiogroup" :aria-label="t('自动检查更新')">
        <button v-for="o in onOff" :key="String(o.value)" type="button" role="radio" :aria-checked="prefs.autoCheck === o.value" @click="setUpdatePrefs({ autoCheck: o.value })">{{ o.label }}</button>
      </div>
    </div>
    <div class="set-row">
      <div>
        <div class="set-l">{{ t('有新版本时') }}</div>
        <div class="set-sub">{{ prefs.autoDownload ? t('在后台下载，下载好后提醒你重启') : t('只在顶栏提醒，由你决定什么时候下载') }}</div>
      </div>
      <div class="set-seg" role="radiogroup" :aria-label="t('有新版本时')">
        <button v-for="o in dlOptions" :key="String(o.value)" type="button" role="radio" :aria-checked="prefs.autoDownload === o.value" @click="setUpdatePrefs({ autoDownload: o.value })">{{ o.label }}</button>
      </div>
    </div>
    <div class="set-row">
      <div>
        <div class="set-l">{{ t('退出时自动安装') }}</div>
        <div class="set-sub">{{ t('已下载好但还没重启时，退出 Sketch Canvas 会顺带装好新版本') }}</div>
      </div>
      <div class="set-seg" role="radiogroup" :aria-label="t('退出时自动安装')">
        <button v-for="o in onOff" :key="String(o.value)" type="button" role="radio" :aria-checked="prefs.installOnQuit === o.value" @click="setUpdatePrefs({ installOnQuit: o.value })">{{ o.label }}</button>
      </div>
    </div>
  </section>
</template>
