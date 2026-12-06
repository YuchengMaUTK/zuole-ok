import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary } from './ErrorBoundary';

function renderWith(error: Error | null, onHome?: () => void) {
  const b = new ErrorBoundary({ children: createElement('p', null, '正常内容'), onHome });
  b.state = error ? ErrorBoundary.getDerivedStateFromError(error) : { error: null };
  return renderToStaticMarkup(createElement('div', null, b.render()));
}

describe('ErrorBoundary', () => {
  it('没出错时原样显示子内容', () => {
    expect(renderWith(null)).toContain('正常内容');
  });

  it('出错时显示能恢复的中文提示，而不是空白页', () => {
    const html = renderWith(new Error('boom'), () => {});
    expect(html).not.toContain('正常内容');
    expect(html).toContain('页面出了点问题');
    expect(html).toContain('重新加载');
    expect(html).toContain('回首页');
    expect(html).toContain('boom');
  });

  it('没有回首页回调时不显示回首页按钮', () => {
    expect(renderWith(new Error('x'))).not.toContain('回首页');
  });
});
