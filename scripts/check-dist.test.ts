import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 脚本，没有类型声明
import { scanDist } from './check-dist.mjs';
import { normalizeBase } from '../vite.config';

const dirs: string[] = [];
function fakeDist(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'dist-check-'));
  dirs.push(d);
  for (const [name, content] of Object.entries(files)) {
    const p = join(d, name);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, content);
  }
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const OK_HTML = '<script type="module" src="/zuole-ok/assets/index-x.js"></script><link rel="stylesheet" href="/zuole-ok/assets/index-x.css">';

describe('scanDist：生产包检查', () => {
  it('干净的包通过', () => {
    const d = fakeDist({ 'index.html': OK_HTML, 'assets/index-x.js': 'console.log("左了OK")', 'privacy.html': '<a href="https://policies.google.com/privacy">' });
    expect(scanDist(d, '/zuole-ok/')).toEqual([]);
  });
  it.each([
    ['window.__ktvMixer=m', '__ktvMixer'],
    ['window.__ktvPlayer=p', '__ktvPlayer'],
    ['import("/docs/measure/measure.ts")', 'docs/measure'],
    ['const p="/' + 'Users/example/project/src/x.ts"', '/Users/'],
    ['//# sourceMappingURL=index.js.map', 'sourcemap'],
    ['title:"开唱 KTV"', '开唱'],
    ['title:"左了Oki"', 'Oki'],
    ['k="AI' + 'zaSyA1234567890abcdefghijklmnopqrstuv"', 'Google API key'],
    ['t="gh' + 'p_abcdefghijklmnopqrstuvwxyz0123456789"', 'GitHub token'],
    ['{api_key:"x"}', 'api key'],
  ])('发现 %s', (js, what) => {
    const d = fakeDist({ 'index.html': OK_HTML, 'assets/index-x.js': js });
    const problems = scanDist(d, '/zuole-ok/');
    expect(problems.join('\n')).toContain(what);
  });
  it('发现 .map 文件和 docs/ 目录', () => {
    const d = fakeDist({ 'index.html': OK_HTML, 'assets/index-x.js.map': '{}', 'docs/measure/index.html': '' });
    const p = scanDist(d, '/zuole-ok/').join('\n');
    expect(p).toContain('sourcemap 文件');
    expect(p).toContain('docs/ 不该进生产包');
  });
  it('index.html 里的资源没带子路径 base 就报错', () => {
    const d = fakeDist({ 'index.html': '<script src="/assets/index-x.js"></script>' });
    expect(scanDist(d, '/zuole-ok/').join('\n')).toContain('没有带 base');
    expect(scanDist(d, '/')).toEqual([]);
  });
});

describe('normalizeBase（VITE_BASE）', () => {
  it('默认 /，前后补 /', () => {
    expect(normalizeBase(undefined)).toBe('/');
    expect(normalizeBase('')).toBe('/');
    expect(normalizeBase('/')).toBe('/');
    expect(normalizeBase('/zuole-ok/')).toBe('/zuole-ok/');
    expect(normalizeBase('zuole-ok')).toBe('/zuole-ok/');
    expect(normalizeBase('/a/b')).toBe('/a/b/');
  });
  it('不合法的值直接报错', () => {
    expect(() => normalizeBase('https://example.com/')).toThrow();
    expect(() => normalizeBase('/../x/')).toThrow();
    expect(() => normalizeBase('/a b/')).toThrow();
  });
});
