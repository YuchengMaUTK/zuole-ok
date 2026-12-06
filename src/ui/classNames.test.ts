import { describe, expect, it } from 'vitest';

/**
 * 用户脚本 / 扩展常往所有页面注入全局 CSS（例如某个用户脚本注入
 * `.slider { position:absolute; inset:0; background:#ccc }`，把整个演唱页盖成灰色）。
 * 这些通用类名我们不用，免得被别人的样式命中。
 */
const RISKY = ['slider', 'switch', 'loader', 'toggle-label', 'round', 'overlay', 'modal', 'popup', 'tooltip'];

const sources = import.meta.glob<string>('./*.{tsx,css}', { query: '?raw', import: 'default', eager: true });
const files = Object.keys(sources);

describe('不用容易被注入样式撞上的通用类名', () => {
  it('找到了要检查的文件', () => {
    expect(files).toContain('./styles.css');
    expect(files).toContain('./Sing.tsx');
    expect(sources['./styles.css'].length).toBeGreaterThan(1000);
  });

  it.each(files)('%s', (f: string) => {
    const src = sources[f];
    const used = new Set<string>();
    if (f.endsWith('.css')) {
      for (const m of src.matchAll(/\.([a-zA-Z_][\w-]*)/g)) used.add(m[1]);
    } else {
      for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g))
        for (const c of (m[1] ?? m[2]).split(/\s+/)) if (c && !c.includes('$')) used.add(c);
    }
    expect([...used].filter((c) => RISKY.includes(c))).toEqual([]);
  });
});
