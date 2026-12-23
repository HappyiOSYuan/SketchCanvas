/** 更新与设置的界面状态：状态机在主进程（main/updater.ts），这里订阅、转发操作，并管面板和设置框的开关。 */
import { computed, reactive, watch } from 'vue';
import { DEFAULT_UPDATE_PREFS } from '../../../shared/updateTypes';
import type { UpdatePrefs, UpdateSnapshot } from '../../../shared/updateTypes';

export const updateUi = reactive({
  snap: { state: { kind: 'idle' }, prefs: { ...DEFAULT_UPDATE_PREFS }, current: '', enabled: false, release: null, lastCheckedAt: 0 } as UpdateSnapshot,
  panelOpen: false,
  settingsOpen: false,
  /** 设置里点的「检查更新」正在进行 */
  manualChecking: false,
  /** 上一次手动检查过（「已是最新版本」只在手动检查后显示） */
  checkedByHand: false,
  /** 「重启并更新」没能开始的原因 */
  installError: '',
});

export type PillKind = 'avail' | 'dl' | 'ready' | 'fail' | null;

/** 版本号：正在说的是哪个版本 */
export const updateVersion = computed(() => {
  const s = updateUi.snap.state;
  return 'version' in s && s.version ? s.version : '';
});

/** 胶囊显示什么；null 不显示 */
export const pillKind = computed<PillKind>(() => {
  const { state, enabled, prefs } = updateUi.snap;
  if (!enabled) return null;
  if (state.kind === 'available') return state.version === prefs.skippedVersion ? null : 'avail';
  if (state.kind === 'downloading') return 'dl';
  if (state.kind === 'ready') return 'ready';
  if (state.kind === 'error') return 'fail';
  return null;
});

function apply(snap: UpdateSnapshot) {
  updateUi.snap = snap;
  if (snap.state.kind !== 'ready') updateUi.installError = '';
}

/** App.vue 启动时调一次；onReady：下载好的那一刻，每个版本一次。返回退订函数。 */
export function initUpdaterUi(onReady: (version: string) => void): () => void {
  const off = window.sa.update.onState(apply);
  void window.sa.update.getState().then(apply);
  const told = new Set<string>();
  const stop = watch(() => (updateUi.snap.state.kind === 'ready' ? updateUi.snap.state.version : ''), (v) => {
    if (!v || told.has(v)) return;
    told.add(v);
    onReady(v);
  });
  const stopPanel = watch(pillKind, (k) => { if (!k) updateUi.panelOpen = false; });
  return () => { off(); stop(); stopPanel(); };
}

export function openSettings() {
  updateUi.panelOpen = false;
  updateUi.settingsOpen = true;
}

export async function checkNow(): Promise<void> {
  if (updateUi.manualChecking) return;
  updateUi.manualChecking = true;
  try {
    await window.sa.update.check();
    apply(await window.sa.update.getState());
    updateUi.checkedByHand = true;
  } finally {
    updateUi.manualChecking = false;
  }
}

export const downloadUpdate = () => window.sa.update.download();
export const skipVersion = (v: string) => window.sa.update.skip(v);
export const openReleasePage = () => window.sa.update.openRelease();
export async function setUpdatePrefs(patch: Partial<UpdatePrefs>): Promise<void> {
  updateUi.snap.prefs = await window.sa.update.setPrefs(patch);
}
export async function restartToUpdate(): Promise<void> {
  updateUi.installError = '';
  const r = await window.sa.update.install();
  if (!r.ok) updateUi.installError = r.message;
}
