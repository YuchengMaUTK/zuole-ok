import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { VideoMeta } from '../core/youtube';
import { isSinging, totalCount } from '../core/queue';
import { queueStore, useQueue } from './queueStore';
import { useVideoLookup } from './useVideoLookup';

interface Props {
  onStart: (videoId: string, start: number, meta: VideoMeta) => void;
  /** 回到正在唱 / 开始唱已点里的歌 */
  onContinue: () => void;
}

export function Home({ onStart, onContinue }: Props) {
  const [text, setText] = useState('');
  const { state, recognize, reset } = useVideoLookup();
  const [added, setAdded] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const queue = useQueue();
  const singing = isSinging(queue);
  const count = totalCount(queue);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  /** 已经在唱 → 加进已点；没在唱 → 直接开唱 */
  function start(videoId: string, startSeconds: number, meta: VideoMeta) {
    if (isSinging(queueStore.get())) {
      queueStore.add({ videoId, ...meta });
      setAdded(`已加入已点：${meta.title}`);
      setText('');
      reset();
      inputRef.current?.focus();
      return;
    }
    onStart(videoId, startSeconds, meta);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // 已识别且输入没变 → 回车/按钮直接开唱
    if (state.kind === 'ready' && state.input === text.trim()) {
      start(state.parsed.videoId, state.parsed.startSeconds, state.meta);
      return;
    }
    if (state.kind === 'loading' && state.input === text.trim()) return;
    setAdded(null);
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
          placeholder={singing ? '粘贴 YouTube 链接，加入已点' : '粘贴 YouTube 链接，开唱'}
          aria-label="YouTube 链接"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (pasted && !text) {
              e.preventDefault();
              setText(pasted.trim());
              setAdded(null);
              void recognize(pasted);
            }
          }}
        />
        <div className="search-actions">
          <button type="submit" className="btn btn-primary" disabled={state.kind === 'loading'}>
            {state.kind === 'loading' ? '识别中…' : ready ? (singing ? '加入已点' : '开始演唱') : singing ? '点歌' : '开唱'}
          </button>
        </div>
      </form>

      {count > 0 && (
        <button type="button" className="btn continue-entry" onClick={onContinue}>
          {queue.current ? '继续' : '开唱'} / 已点 {count} 首
          {queue.current?.title && <span className="continue-title">正在唱：{queue.current.title}</span>}
        </button>
      )}

      <div className="home-result" aria-live="polite">
        {added && <p className="notice">{added}</p>}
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
                  onClick={() => start(ready.parsed.videoId, ready.parsed.startSeconds, ready.meta)}
                >
                  {singing ? '加入已点' : '开始演唱'}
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
