import { useRef, useState, type FormEvent } from 'react';
import type { QueueState } from '../core/queue';
import { queueStore } from './queueStore';
import { useVideoLookup } from './useVideoLookup';

/** 演唱页的点歌输入框：粘贴即识别，回车加入已点。不影响正在播放的歌。 */
export function QueueAdder({ onAdded }: { onAdded: (msg: string) => void }) {
  const [text, setText] = useState('');
  const { state, recognize, reset } = useVideoLookup();
  const inputRef = useRef<HTMLInputElement>(null);
  const ready = state.kind === 'ready' && state.input === text.trim() ? state : null;

  function add(videoId: string, meta: { title: string; author: string; thumbnailUrl: string }) {
    const { playedNow } = queueStore.add({ videoId, ...meta });
    onAdded(playedNow ? `开始播放：${meta.title}` : `已加入已点：${meta.title}`);
    setText('');
    reset();
    inputRef.current?.focus();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (ready) return add(ready.parsed.videoId, ready.meta);
    if (state.kind === 'loading' && state.input === text.trim()) return;
    const value = text;
    const r = await recognize(value);
    // 回车 = 识别完直接加入（输入框内容没被改过的话）
    if (r && inputRef.current?.value.trim() === value.trim()) add(r.parsed.videoId, r.meta);
  }

  return (
    <div className="queue-adder">
      <form className="controls-row" onSubmit={onSubmit}>
        <input
          ref={inputRef}
          className="adder-input"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="粘贴 YouTube 链接，回车加入已点"
          aria-label="点歌：YouTube 链接"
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
        <button type="submit" className="btn btn-primary" disabled={state.kind === 'loading'}>
          {state.kind === 'loading' ? '识别中…' : '加入已点'}
        </button>
        {ready && (
          <div className="adder-preview" title={ready.meta.title}>
            <img src={ready.meta.thumbnailUrl} alt="" referrerPolicy="no-referrer" />
            <span className="adder-title">{ready.meta.title}</span>
            {ready.meta.author && <span className="now-author"> · {ready.meta.author}</span>}
            <span className="hint">按回车加入</span>
          </div>
        )}
      </form>
      {state.kind === 'error' && <div className="notice notice-error">{state.message}</div>}
    </div>
  );
}

/** 已点列表：正在唱、下一首，以及删除 / 置顶 / 上下移动 / 拖动排序 */
export function QueueList({ queue }: { queue: QueueState }) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const { current, upcoming } = queue;
  const next = upcoming[0];

  return (
    <aside className="queue" aria-label="已点列表">
      <div className="queue-head">
        <div className="queue-now">
          <span className="queue-label">正在唱</span>
          <span className="queue-now-title">{current?.title || '—'}</span>
        </div>
        <div className="queue-now">
          <span className="queue-label">下一首</span>
          <span className="queue-now-title">{next ? next.title || next.videoId : '（无）'}</span>
        </div>
      </div>
      <div className="queue-title">已点 {upcoming.length} 首</div>
      {upcoming.length === 0 ? (
        <p className="queue-empty">已点列表空了，粘贴链接继续点歌</p>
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
              <span className="queue-index">{i + 1}</span>
              <img className="queue-thumb" src={item.thumbnailUrl} alt="" referrerPolicy="no-referrer" draggable={false} />
              <div className="queue-info">
                <div className="queue-item-title" title={item.title}>
                  {item.title || item.videoId}
                </div>
                {item.author && <div className="queue-item-author">{item.author}</div>}
                <div className="queue-actions">
                  <button className="btn btn-small" onClick={() => queueStore.moveToTop(item.key)} disabled={i === 0} title="下一首唱">
                    置顶
                  </button>
                  <button className="btn btn-small" onClick={() => queueStore.moveBy(item.key, -1)} disabled={i === 0} aria-label="上移">
                    ↑
                  </button>
                  <button
                    className="btn btn-small"
                    onClick={() => queueStore.moveBy(item.key, 1)}
                    disabled={i === upcoming.length - 1}
                    aria-label="下移"
                  >
                    ↓
                  </button>
                  <button className="btn btn-small" onClick={() => queueStore.remove(item.key)}>
                    删除
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
