import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchVideoMeta, OEmbedError, parseYouTubeUrl, type ParsedVideo, type VideoMeta } from '../core/youtube';

type State =
  | { kind: 'idle' }
  | { kind: 'loading'; input: string }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; input: string; parsed: ParsedVideo; meta: VideoMeta };

interface Props {
  onStart: (videoId: string, start: number, meta: VideoMeta) => void;
}

export function Home({ onStart }: Props) {
  const [text, setText] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => abortRef.current?.abort();
  }, []);

  async function recognize(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
      setState({ kind: 'error', message: '请先粘贴一个 YouTube 链接。' });
      return;
    }
    const parsed = parseYouTubeUrl(trimmed);
    if (!parsed) {
      setState({
        kind: 'error',
        message: '没认出这是 YouTube 视频链接。支持 youtube.com/watch?v=…、youtu.be/…、/shorts/…、/embed/… 等格式。',
      });
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ kind: 'loading', input: trimmed });
    try {
      const meta = await fetchVideoMeta(parsed.videoId, undefined, ac.signal);
      if (ac.signal.aborted) return;
      setState({ kind: 'ready', input: trimmed, parsed, meta });
    } catch (err) {
      if (ac.signal.aborted) return;
      setState({
        kind: 'error',
        message: err instanceof OEmbedError ? err.message : '获取视频信息失败，请稍后重试。',
      });
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // 已识别且输入没变 → 回车/按钮直接开唱
    if (state.kind === 'ready' && state.input === text.trim()) {
      onStart(state.parsed.videoId, state.parsed.startSeconds, state.meta);
      return;
    }
    if (state.kind === 'loading' && state.input === text.trim()) return;
    void recognize(text);
  }

  const ready = state.kind === 'ready' && state.input === text.trim() ? state : null;

  return (
    <main className="home">
      <h1 className="logo">
        <span>开唱</span>
        <small>KTV</small>
      </h1>
      <form className="search" onSubmit={onSubmit}>
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="粘贴 YouTube 链接，开唱"
          aria-label="YouTube 链接"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (pasted && !text) {
              e.preventDefault();
              setText(pasted.trim());
              void recognize(pasted);
            }
          }}
        />
        <div className="search-actions">
          <button type="submit" className="btn btn-primary" disabled={state.kind === 'loading'}>
            {state.kind === 'loading' ? '识别中…' : ready ? '开始演唱' : '开唱'}
          </button>
        </div>
      </form>

      <div className="home-result" aria-live="polite">
        {state.kind === 'error' && <p className="notice notice-error">{state.message}</p>}
        {ready && (
          <div className="card">
            <img className="card-thumb" src={ready.meta.thumbnailUrl} alt="" referrerPolicy="no-referrer" />
            <div className="card-body">
              <div className="card-title" title={ready.meta.title}>
                {ready.meta.title}
              </div>
              {ready.meta.author && <div className="card-author">频道 · {ready.meta.author}</div>}
              <div className="card-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onStart(ready.parsed.videoId, ready.parsed.startSeconds, ready.meta)}
                >
                  开始演唱
                </button>
                <span className="hint">或按回车</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="home-footer">只通过 YouTube 官方嵌入播放器播放，不下载任何视频或音频</footer>
    </main>
  );
}
