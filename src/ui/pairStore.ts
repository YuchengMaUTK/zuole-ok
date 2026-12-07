/** 原唱 / 伴奏配对的全局 store。逻辑在 core/pairs.ts，这里只负责保存状态、通知 React、写 localStorage。 */
import { useSyncExternalStore } from 'react';
import * as P from '../core/pairs';

let map: P.PairMap = P.loadPairs();
const listeners = new Set<() => void>();

function set(next: P.PairMap) {
  if (next === map) return;
  map = next;
  P.savePairs(map);
  listeners.forEach((l) => l());
}

export const pairStore = {
  get: () => map,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  pair: (a: { videoId: string; title: string; role: P.Role }, b: { videoId: string; title: string }) => set(P.setPair(map, a, b)),
  unpair: (videoId: string) => set(P.unpair(map, videoId)),
  swap: (videoId: string) => set(P.swapRoles(map, videoId)),
  setOffset: (videoId: string, offset: number) => set(P.setOffset(map, videoId, offset)),
  setVolume: (videoId: string, volume: number) => set(P.setVersionVolume(map, videoId, volume)),
};

export function usePairs(): P.PairMap {
  return useSyncExternalStore(pairStore.subscribe, pairStore.get);
}
