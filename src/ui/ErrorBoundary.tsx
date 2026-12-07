import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * 页面出错时不要整页灰掉：显示一个能恢复的提示。
 * 常见原因是浏览器扩展 / 翻译 / 用户脚本改了页面结构，刷新或换无痕窗口通常就好。
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; onHome?: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[左了Oki] 页面出错', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { onHome } = this.props;
    return (
      <div className="ktv-crash" role="alert">
        <h2>页面出了点问题</h2>
        <p>可能是浏览器扩展或翻译改动了页面。可以重新加载，或换无痕窗口打开。</p>
        <div className="ktv-crash-actions">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            重新加载
          </button>
          {onHome && (
            <button
              type="button"
              className="btn"
              onClick={onHome}
            >
              回首页
            </button>
          )}
        </div>
        <p className="ktv-crash-detail">{error.message}</p>
      </div>
    );
  }
}
