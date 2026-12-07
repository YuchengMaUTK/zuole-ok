/**
 * 已点列表的全局 store（首页和演唱页共用）。逻辑全在 core/queue.ts，这里只负责
 * 同步保存状态、通知 React、写 localStorage。操作是同步的，调用后立刻能读到新状态。
 */
import { useSyncExternalStore } from 'react';
import * as Q from '../core/queue';
import { continueTarget } from '../core/session';
import { clearProgress } from '../core/progress';
import type { VideoMeta } from '../core/youtube';

let state: Q.QueueState = Q.loadQueue();
const listeners = new Set<() => void>();

function set(next: Q.QueueState) {
  if (next === state) return;
  // 换了一首（含同一首被重新点）：上一首的播放进度作废，刷新后不会误接着唱
  if (next.current?.key !== state.current?.key) clearProgress();
  state = next;
  Q.saveQueue(state);
  listeners.forEach((l) => l());
}

export const queueStore = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** 加进已点。当前没有歌、或者已经唱完停在画面上时，直接开始唱这首。 */
  add(song: Q.QueueSong): { playedNow: boolean } {
    if (!state.current || state.finished) {
      set(Q.playNow(state, song));
      return { playedNow: true };
    }
    set(Q.enqueue(state, song));
    return { playedNow: false };
  },
  playNow: (song: Q.QueueSong, start = 0) => set(Q.playNow(state, song, start)),
  /** 首页“继续”：回到正在唱的这首（不换歌），唱完了才开始下一首 */
  continueSinging() {
    const r = continueTarget(state);
    set(r.state);
    return r.target;
  },
  remove: (key: string) => set(Q.remove(state, key)),
  moveToTop: (key: string) => set(Q.moveToTop(state, key)),
  moveBy: (key: string, delta: number) => set(Q.moveBy(state, key, delta)),
  moveTo: (from: number, to: number) => set(Q.moveTo(state, from, to)),
  advance() {
    const r = Q.advance(state);
    set(r.state);
    return r.next;
  },
  skipFailed(failedKey: string) {
    const r = Q.skipFailed(state, failedKey);
    set(r.state);
    return r;
  },
  switchVersion: (key: string, song: Q.QueueSong) => set(Q.switchVersion(state, key, song)),
  markPlaying: () => set(Q.markPlaying(state)),
  updateCurrentMeta: (videoId: string, meta: VideoMeta) => set(Q.updateCurrentMeta(state, videoId, meta)),
};

export function useQueue(): Q.QueueState {
  return useSyncExternalStore(queueStore.subscribe, queueStore.get);
}
