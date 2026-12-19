// 把 app/build/icon.svg 嵌进 template.html，生成 splash.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const svg = fs.readFileSync(path.join(dir, '../../../app/build/icon.svg'), 'utf8').replace(/ width="1024" height="1024"/, '');
fs.writeFileSync(path.join(dir, 'splash.html'), fs.readFileSync(path.join(dir, 'template.html'), 'utf8').replace('__SVG__', svg));
