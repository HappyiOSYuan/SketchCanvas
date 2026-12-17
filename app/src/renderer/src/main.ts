import { createApp } from 'vue';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import App from './App.vue';
import { installImeGuard } from './lib/ime';
import './styles.css';

installImeGuard(document);
createApp(App).mount('#app');
