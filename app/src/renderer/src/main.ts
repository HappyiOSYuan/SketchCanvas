import { createApp } from 'vue';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import App from './App.vue';
import { initI18n } from './lib/i18n';
import { installImeGuard } from './lib/ime';
import { installChrome } from './lib/platform';
import './styles.css';

installImeGuard(document);
initI18n();
installChrome();
// 截图模式：关掉全部动效，截到的是终态
if (new URLSearchParams(location.search).get('shot') === '1' && new URLSearchParams(location.search).get('motion') !== '1') document.documentElement.classList.add('no-motion');
createApp(App).mount('#app');
