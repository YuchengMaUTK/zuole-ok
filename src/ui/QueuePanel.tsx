import { useEffect, useRef, useState, type FormEvent } from 'react';
import { upcomingCount, type QueueState } from '../core/queue';
import { displayTitle } from '../core/title';
import { getPair, pairDisplayTitle, roleLabel, type PairMap } from '../core/pairs';
import { usePairs } from './pairStore';
import { Icon } from './icons';
import { queueStore } from './queueStore';
import { useVideoLookup } from './useVideoLookup';
import { readClipboardText } from '../core/mobile';

export interface NoticeInput {
  kind: 'info' | 'error';
  text: string;
  href?: string;
  sticky?: boolean;
}

type Meta = { title: string; author: string; thumbnailUrl: string };

/**
 * 演唱页的点歌输入框：粘贴即识别，回车加入已点。不影响正在播放的歌。
 * pairing 时同一个输入框改为“粘贴另一个版本（原唱或伴奏）的链接”，识别后交给 onPair。
 */
export function QueueAdder({
  onNotice,
  pairing = false,
  onPair,
  onCancelPair,
  canPaste = false,
}: {
  onNotice: (n: NoticeInput | null) => void;
  pairing?: boolean;
  onPair?: (videoId: string, meta: Meta) => void;
  onCancelPair?: () => void;
  /** 浏览器支持 clipboard.readText 时，手机上在输入框旁边放一个“粘贴”按钮 */
  canPaste?: boolean;
}) {
  const [text, setText] = useState('');
  const { state, recognize, reset } = useVideoLookup();
  const inputRef = useRef<HTMLInputElement>(null);
  const ready = state.kind === 'ready' && state.input === text.trim() ? state : null;

  // 进入配对：清空并聚焦输入框；退出配对：清掉没提交的内容
  useEffect(() => {
    setText('');
    reset();
    if (pairing) inputRef.current?.focus();
  }, [pairing, reset]);

  function add(videoId: string, meta: Meta) {
    if (pairing) {
      setText('');
      reset();
      onPair?.(videoId, meta);
      return;
    }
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
    if ((addWhenReady || pairing) && inputRef.current?.value.trim() === value.trim()) add(r.parsed.videoId, r.meta);
    else onNotice({ kind: 'info', text: `${displayTitle(r.meta.title)}，按回车点歌`, sticky: true });
  }

  /** “粘贴”按钮：读剪贴板，识别完直接点歌（读不到 / 被拒绝就什么都不做） */
  async function pasteFromClipboard() {
    const pasted = await readClipboardText(navigator);
    if (!pasted) return inputRef.current?.focus();
    setText(pasted);
    // run 会对比输入框里的内容，等 React 把 value 写进去
    if (inputRef.current) inputRef.current.value = pasted;
    void run(pasted, true);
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
    <form className={`adder${pairing ? ' is-pairing' : ''}${canPaste ? ' has-paste' : ''}`} onSubmit={onSubmit} role="search">
      <Icon name="link" size={16} className="adder-icon" />
      <input
        ref={inputRef}
        className="adder-input"
        type="text"
        inputMode="url"
        enterKeyHint="go"
        autoComplete="off"
        spellCheck={false}
        placeholder={pairing ? '粘贴另一个版本的链接' : '粘贴链接点歌'}
        aria-label={pairing ? '配对：粘贴这首歌另一个版本（原唱或伴奏）的 YouTube 链接' : '点歌：粘贴 YouTube 链接后按回车'}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && pairing) {
            e.preventDefault();
            onCancelPair?.();
          }
        }}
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
      {canPaste && (
        <button type="button" className="adder-paste" onClick={() => void pasteFromClipboard()} title="粘贴" aria-label="粘贴链接">
          <Icon name="paste" size={18} />
        </button>
      )}
      {pairing && (
        <button type="button" className="adder-cancel" onClick={onCancelPair} title="取消配对" aria-label="取消配对">
          <Icon name="close" size={14} />
        </button>
      )}
    </form>
  );
}

/** 已点列表：正在唱、下一首，以及删除 / 置顶 / 上下移动 / 拖动排序 */
export function QueueList({ queue, open, onClose }: { queue: QueueState; open: boolean; onClose: () => void }) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const { current, upcoming } = queue;
  const pairs = usePairs();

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
            {pairDisplayTitle(pairs, current.videoId, current.title) || '加载中…'}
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
                  {pairDisplayTitle(pairs, item.videoId, item.title) || item.videoId}
                </div>
                <VersionTag pairs={pairs} itemKey={item.key} videoId={item.videoId} />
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

/** 已点里配过对的歌：小标签显示先唱原唱还是伴奏，点一下换成另一个版本 */
function VersionTag({ pairs, itemKey, videoId }: { pairs: PairMap; itemKey: string; videoId: string }) {
  const pair = getPair(pairs, videoId);
  if (!pair) return null;
  const partner = pairs[pair.partner];
  const label = roleLabel(pair.role);
  return (
    <button
      type="button"
      className={`version-tag is-${pair.role}`}
      title={`先唱${label}（点一下改为${roleLabel(partner.role)}）`}
      aria-label={`先唱${label}，点一下改为${roleLabel(partner.role)}`}
      onClick={() =>
        queueStore.switchVersion(itemKey, {
          videoId: pair.partner,
          title: partner.title,
          author: '',
          thumbnailUrl: `https://i.ytimg.com/vi/${pair.partner}/hqdefault.jpg`,
        })
      }
    >
      {label}
    </button>
  );
}
