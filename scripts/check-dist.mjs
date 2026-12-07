// 发布前检查：扫描 vite build 的产物（默认 dist/），确认没有开发用的东西、没有 key / token、没有本机路径、没有 sourcemap。
// 用法：node scripts/check-dist.mjs [dist 目录]（npm run build 最后会自动跑；VITE_BASE 会用来检查 index.html 里的资源路径）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** [说明, 正则]：任何文本文件里出现就算失败 */
export const FORBIDDEN = [
  ['调试入口 __ktvMixer', /__ktvMixer/],
  ['调试入口 __ktvPlayer', /__ktvPlayer/],
  ['测量页调试入口 __measure', /__measure\b/],
  ['测量页 docs/measure', /docs\/measure|measure\.ts/],
  ['本机路径 /Users/', /\/Users\//],
  ['本机路径 /home/', /\/home\/[a-z]/],
  ['本机路径 file://', /file:\/\/\//],
  ['sourcemap 引用', /sourceMappingURL/],
  ['旧名字「开唱」', /开唱/],
  ['写错的名字 Oki', /左了Oki|zuole-oki/i],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|github_pat_/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['OpenAI / Anthropic key', /\bsk-(ant-)?[A-Za-z0-9_-]{20,}/],
  ['私钥', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['api key 字样', /api[_-]?key|apikey|access[_-]?token|client[_-]?secret/i],
];

const TEXT = /\.(html|js|mjs|css|json|txt|svg|webmanifest|xml)$/i;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** 返回问题列表（空 = 通过） */
export function scanDist(dir, base = '/') {
  const problems = [];
  const files = walk(dir);
  const rel = (p) => relative(dir, p).split('\\').join('/');
  if (!files.some((f) => rel(f) === 'index.html')) problems.push('没有 index.html');
  for (const f of files) {
    const r = rel(f);
    if (r.endsWith('.map')) problems.push(`${r}: sourcemap 文件`);
    if (r.startsWith('docs/')) problems.push(`${r}: docs/ 不该进生产包`);
    if (!TEXT.test(r)) continue;
    const src = readFileSync(f, 'utf8');
    for (const [what, re] of FORBIDDEN) {
      const m = re.exec(src);
      if (m) problems.push(`${r}: ${what}（…${src.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ')}…）`);
    }
  }
  // index.html 里的站内资源都要带上 base（子路径部署时才能加载）
  const indexFile = files.find((f) => rel(f) === 'index.html');
  if (indexFile) {
    const html = readFileSync(indexFile, 'utf8');
    for (const m of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      const url = m[1];
      if (/^(https?:)?\/\//.test(url) || url.startsWith('data:') || url.startsWith('#')) continue;
      if (!url.startsWith(base)) problems.push(`index.html: 资源 ${url} 没有带 base ${base}`);
    }
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] ?? 'dist';
  const raw = (process.env.VITE_BASE || '').trim().replace(/^\/+|\/+$/g, '');
  const base = raw ? `/${raw}/` : '/';
  const problems = scanDist(dir, base);
  if (problems.length) {
    console.error(`✗ ${dir} 检查没通过：`);
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  console.log(`✓ ${dir} 检查通过（base ${base}）：没有调试入口、测量页、本机路径、key/token、sourcemap`);
}
