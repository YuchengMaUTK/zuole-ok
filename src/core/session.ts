/**
 * 演唱页“会话”的纯逻辑：首页和演唱页切换时，播放器、麦克风保持不变。
 * 与 UI 无关，便于测试。
 */
import { advance, type QueueItem, type QueueState } from './queue';

export type Page = 'home' | 'sing';

/**
 * 演唱页（播放器 + 麦克风）是否保持挂载。
 * 第一次进入演唱页后，只要还有正在唱的歌就一直挂着：回首页只是隐藏并暂停，不卸载。
 */
export function keepSingMounted(wasMounted: boolean, page: Page, hasCurrent: boolean): boolean {
  if (!hasCurrent) return false;
  return wasMounted || page === 'sing';
}

/**
 * 首页点“继续”：有正在唱（含已暂停）的歌就回到这首，不换歌、不从头；
 * 正在唱的已经唱完且已点里还有歌，或者根本没有正在唱的，就开始下一首。
 */
export function continueTarget(s: QueueState): { state: QueueState; target: QueueItem | null } {
  if (s.current && (!s.finished || s.upcoming.length === 0)) return { state: s, target: s.current };
  const r = advance(s);
  return { state: r.state, target: r.next ?? r.state.current };
}

/**
 * 演唱页显示/隐藏切换时播放器该做什么：
 * - 隐藏（回首页）→ 暂停，记下进度
 * - 重新显示 → 如果播放器里仍是同一首（key 相同），直接接着播，不 seek、不重新加载；
 *   换了歌的情况交给切歌逻辑（loadVideoById）处理。
 */
export function visibilityAction(
  wasVisible: boolean,
  visible: boolean,
  loadedKey: string | null,
  currentKey: string | null,
): 'pause' | 'resume' | null {
  if (wasVisible === visible) return null;
  if (!visible) return 'pause';
  return loadedKey !== null && loadedKey === currentKey ? 'resume' : null;
}
