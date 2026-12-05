import { useEffect, useRef, useState, type FormEvent } from 'react';
import { upcomingCount, type QueueState } from '../core/queue';
import { displayTitle } from '../core/title';
import { Icon } from './icons';
import { queueStore } from './queueStore';
import { useVideoLookup } from './useVideoLookup';

export interface NoticeInput {
  kind: 'info' | 'error';
  text: string;
  href?: string;
  sticky?: boolean;
}

/** 演唱页的点歌输入框：粘贴即识别，回车加入已点。不影响正在播放的歌。 */
export function QueueAdder({ onNotice }: { onNotice: (n: NoticeInput | null) => void }) {
  const [text, setText] = useState('');
  const { state, recognize, reset } = useVideoLookup();
  const inputRef = useRef<HTMLInputElement>(null);
  const ready = state.kind === 'ready' && state.input === text.trim() ? state : null;

  function add(videoId: string, meta: { title: string; author: string; thumbnailUrl: string }) {
    const { playedNow } = queueStore.add({ videoId, ...meta });
    onNotice({ kind: 'info', text: playedNow ? `开始唱：${displayTitle(meta.title)}` : `已点：${displayTitle(meta.title)}` });
    setText('');
    reset();
  }

  async function run(value: string, addWhenReady: boolean) {
    if (!value.trim()) return;
    onNotice({ kind: 'info', text: '正在识别…', sticky: true });
    const r = await recognize(value);
    if (!r) return;
    // 回车 = 识别完直接加入（输入框内容没被改过的话）
    if (addWhenReady && inputRef.current?.value.trim() === value.trim()) add(r.parsed.videoId, r.meta);
    else onNotice({ kind: 'info', text: `${displayTitle(r.meta.title)}，按回车点歌`, sticky: true });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (ready) return add(ready.parsed.videoId, ready.meta);
    if (state.kind === 'loading' && state.input === text.trim()) return;
    void run(text, true);
  }

  // 识别失败的提示交给演唱页的提示条显示
  const errorMessage = state.kind === 'error' ? state.message : null;
  useEffect(() => {
    if (errorMessage) onNotice({ kind: 'error', text: errorMessage });
  }, [errorMessage, onNotice]);

  return (
    <form className="adder" onSubmit={onSubmit} role="search">
      <Icon name="link" size={16} className="adder-icon" />
      <input
        ref={inputRef}
        className="adder-input"
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        placeholder="粘贴链接点歌"
        aria-label="点歌：粘贴 YouTube 链接后按回车"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => !text && state.kind !== 'loading' && reset()}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          if (pasted && !text) {
            e.preventDefault();
            setText(pasted.trim());
            void run(pasted, false);
          }
        }}
      />
    </form>
  );
}

/** 已点列表：正在唱、下一首，以及删除 / 置顶 / 上下移动 / 拖动排序 */
export function QueueList({ queue, open, onClose }: { queue: QueueState; open: boolean; onClose: () => void }) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const { current, upcoming } = queue;

  return (
    <aside className={`queue${open ? ' is-open' : ''}`} aria-label="已点列表" aria-hidden={!open} inert={!open}>
      <div className="side-head">
        <h2>
          已点 <span className="count" data-testid="queue-count">{upcomingCount(queue)}</span> 首
        </h2>
        <button className="icon-btn icon-btn-sm" onClick={onClose} title="收起已点" aria-label="收起已点">
          <Icon name="close" size={18} />
        </button>
      </div>
      {current && (
        <div className="queue-now">
          <span className="queue-tag">正在唱</span>
          <span className="queue-now-title" title={current.title}>
            {displayTitle(current.title) || '加载中…'}
          </span>
        </div>
      )}
      {upcoming.length === 0 ? (
        <p className="queue-empty">还没有点歌，在下方粘贴链接点歌</p>
      ) : (
        <ol className="queue-list">
          {upcoming.map((item, i) => (
            <li
              key={item.key}
              className={`queue-item${dragOver === i && dragFrom !== null && dragFrom !== i ? ' drag-over' : ''}${dragFrom === i ? ' dragging' : ''}`}
              draggable
              onDragStart={(e) => {
                setDragFrom(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item.key);
              }}
              onDragOver={(e) => {
                if (dragFrom === null) return;
                e.preventDefault();
                setDragOver(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null) queueStore.moveTo(dragFrom, i);
                setDragFrom(null);
                setDragOver(null);
              }}
              onDragEnd={() => {
                setDragFrom(null);
                setDragOver(null);
              }}
            >
              <div className="queue-thumb-wrap">
                <img className="queue-thumb" src={item.thumbnailUrl} alt="" referrerPolicy="no-referrer" draggable={false} />
                <span className="queue-index">{i === 0 ? '下一首' : i + 1}</span>
              </div>
              <div className="queue-info">
                <div className="queue-item-title" title={item.title}>
                  {displayTitle(item.title) || item.videoId}
                </div>
              </div>
              <div className="queue-actions">
                <button className="icon-btn icon-btn-xs" onClick={() => queueStore.moveToTop(item.key)} disabled={i === 0} title="置顶" aria-label="置顶">
                  <Icon name="top" size={16} />
                </button>
                <button className="icon-btn icon-btn-xs" onClick={() => queueStore.moveBy(item.key, -1)} disabled={i === 0} title="上移" aria-label="上移">
                  <Icon name="up" size={16} />
                </button>
                <button
                  className="icon-btn icon-btn-xs"
                  onClick={() => queueStore.moveBy(item.key, 1)}
                  disabled={i === upcoming.length - 1}
                  title="下移"
                  aria-label="下移"
                >
                  <Icon name="down" size={16} />
                </button>
                <button className="icon-btn icon-btn-xs icon-btn-danger" onClick={() => queueStore.remove(item.key)} title="删除" aria-label="删除">
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
