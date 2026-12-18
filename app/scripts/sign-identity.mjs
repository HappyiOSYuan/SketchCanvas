// 本地打包用的签名身份：钥匙串里有自签名证书「Sketch Canvas Local」就用它（重装后系统仍认得是同一个 app），
// 没有就退回临时签名（ad-hoc，"-"）。只影响 npm run dist；给别人的 dist:share 始终是临时签名。
import { execFileSync } from 'node:child_process';

const NAME = 'Sketch Canvas Local';
let id = '-';
try {
  const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  if (out.includes(`"${NAME}"`)) id = NAME;
} catch { /* 没有 security 命令或查不到：临时签名 */ }
process.stdout.write(id);
