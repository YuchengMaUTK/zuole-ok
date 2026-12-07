import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { VideoMeta } from '../core/youtube';
import { isSinging, upcomingCount } from '../core/queue';
import { Icon } from './icons';
import { displayTitle } from '../core/title';
import { queueStore, useQueue } from './queueStore';
import { usePairs } from './pairStore';
import { pairDisplayTitle } from '../core/pairs';
import { useVideoLookup } from './useVideoLookup';
import { canReadClipboard, readClipboardText } from '../core/mobile';

interface Props {
  onStart: (videoId: string, start: number, meta: VideoMeta) => void;
  /** 回到正在唱 / 开始唱已点里的歌 */
  onContinue: () => void;
}

export function Home({ onStart, onContinue }: Props) {
  const [text, setText] = useState('');
  const { state, recognize, reset } = useVideoLookup();
  const [added, setAdded] = useState<string | null>(null);
  const [canPaste] = useState(() => canReadClipboard(navigator, window.isSecureContext));
  const inputRef = useRef<HTMLInputElement>(null);
  const queue = useQueue();
  const pairs = usePairs();
  const singing = isSinging(queue);
  const count = upcomingCount(queue);
  const showContinue = !!queue.current || count > 0;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  /** 已经在唱 → 加进已点；没在唱 → 直接开始唱 */
  function start(videoId: string, startSeconds: number, meta: VideoMeta) {
    if (isSinging(queueStore.get())) {
      queueStore.add({ videoId, ...meta });
      setAdded(`已点：${displayTitle(meta.title)}`);
      setText('');
      reset();
      inputRef.current?.focus();
      return;
    }
    onStart(videoId, startSeconds, meta);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // 已识别且输入没变 → 回车/按钮直接开始唱
    if (state.kind === 'ready' && state.input === text.trim()) {
      start(state.parsed.videoId, state.parsed.startSeconds, state.meta);
      return;
    }
    if (state.kind === 'loading' && state.input === text.trim()) return;
    setAdded(null);
    void recognize(text);
  }

  const ready = state.kind === 'ready' && state.input === text.trim() ? state : null;

  /** “粘贴”按钮：读剪贴板并识别；不支持或用户拒绝就安静地把光标放进输入框 */
  async function paste() {
    const pasted = await readClipboardText(navigator);
    if (!pasted) return inputRef.current?.focus();
    setText(pasted);
    setAdded(null);
    void recognize(pasted);
  }

  return (
    <main className="home">
      <h1 className="logo">
        <span>左了</span>OK
      </h1>
      <p className="tagline">左了也要唱</p>
      <form className="search" onSubmit={onSubmit}>
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          inputMode="url"
          enterKeyHint="go"
          autoComplete="off"
          spellCheck={false}
          placeholder={singing ? '粘贴 YouTube 链接点歌' : '粘贴 YouTube 链接，开始唱'}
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
          {canPaste && (
            <button type="button" className="btn home-paste" onClick={() => void paste()} data-testid="paste">
              <Icon name="paste" size={18} />
              粘贴
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={state.kind === 'loading'}>
            {state.kind === 'loading' ? '识别中…' : ready ? (singing ? '加入已点' : '开始演唱') : singing ? '点歌' : '开始唱'}
          </button>
        </div>
      </form>

      {showContinue && (
        <button type="button" className="continue-entry" onClick={onContinue} data-testid="continue">
          <span className="continue-icon">
            <Icon name="play" size={20} />
          </span>
          <span className="continue-text">
            <span className="continue-label">{queue.current ? '继续唱' : '开始唱'}</span>
            <span className="continue-sub">
              {queue.current?.title && (
                <span className="continue-title" title={queue.current.title}>
                  {pairDisplayTitle(pairs, queue.current.videoId, queue.current.title)}
                </span>
              )}
              {count > 0 && <span className="continue-count">已点 {count} 首</span>}
            </span>
          </span>
        </button>
      )}

      <div className="home-result" aria-live="polite">
        {added && <p className="notice" role="status">{added}</p>}
        {state.kind === 'error' && <p className="notice notice-error">{state.message}</p>}
        {ready && (
          <div className="card">
            <img className="card-thumb" src={ready.meta.thumbnailUrl} alt="" referrerPolicy="no-referrer" />
            <div className="card-body">
              <div className="card-title" title={ready.meta.title}>
                {displayTitle(ready.meta.title)}
              </div>
              <div className="card-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => start(ready.parsed.videoId, ready.parsed.startSeconds, ready.meta)}
                >
                  {singing ? '加入已点' : '开始演唱'}
                </button>
                <kbd className="kbd">回车</kbd>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
