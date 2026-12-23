// 没有组件挂载环境：能跑的跑逻辑，组件里的约定查源码
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openSettings, updateUi } from '../src/renderer/src/lib/updater';

const src = (p: string) => readFileSync(join(__dirname, '../src/renderer/src', p), 'utf8');

describe('设置入口与更新面板', () => {
  it('打开设置时收起更新面板', () => {
    updateUi.panelOpen = true;
    openSettings();
    expect(updateUi).toMatchObject({ settingsOpen: true, panelOpen: false });
    updateUi.settingsOpen = false;
  });
  it('开始页齿轮在更新胶囊右边，画布「更多」菜单末尾有设置', () => {
    const start = src('views/StartView.vue');
    expect(start.indexOf('b-settings')).toBeGreaterThan(start.indexOf('<UpdatePill'));
    expect(start).toContain('@click="openSettings"');
    const top = src('components/TopIslands.vue');
    expect(top.indexOf('data-test="menu-settings"')).toBeGreaterThan(top.indexOf("pick('reveal')"));
    expect(top).toContain("if (a === 'settings') openSettings();");
  });
  it('面板打开时焦点给面板本身，不给「重启并更新」「下载更新」', () => {
    const panel = src('components/UpdatePanel.vue');
    expect(panel).toContain('root.value?.focus();');
    expect(panel).toContain('tabindex="-1"');
    expect(panel).not.toMatch(/autofocus|querySelector[^\n]*primary/);
    expect(panel).toContain("document.querySelector<HTMLElement>('[data-au-pill]')?.focus();");
  });
});
