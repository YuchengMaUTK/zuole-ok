import { useCallback, useEffect, useState } from 'react';
import { isValidVideoId, parseTimeParam, type VideoMeta } from '../core/youtube';
import { Home } from './Home';
import { Sing } from './Sing';
import { queueStore, useQueue } from './queueStore';

/** 极简 hash 路由：#/ 首页，#/sing/<videoId>?t=秒 演唱页（地址栏始终是正在唱的那首） */
type Route = { page: 'home' } | { page: 'sing'; videoId: string; start: number };

function parseHash(hash: string): Route {
  const m = /^#\/sing\/([^?]+)(?:\?(.*))?$/.exec(hash);
  if (m && isValidVideoId(m[1])) {
    const start = parseTimeParam(new URLSearchParams(m[2] ?? '').get('t'));
    return { page: 'sing', videoId: m[1], start };
  }
  return { page: 'home' };
}

const thumbFor = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

/** 打开 #/sing/<id> 时，让“正在唱”和地址栏一致（直接打开链接 / 浏览器前进后退） */
function syncQueueWithRoute(r: Route) {
  if (r.page !== 'sing') return;
  if (queueStore.get().current?.videoId === r.videoId) return;
  // 标题等信息由演唱页再补查 oEmbed
  queueStore.playNow({ videoId: r.videoId, title: '', author: '', thumbnailUrl: thumbFor(r.videoId) });
}

export function App() {
  const [route, setRoute] = useState<Route>(() => {
    const r = parseHash(location.hash);
    syncQueueWithRoute(r);
    return r;
  });
  const queue = useQueue();

  useEffect(() => {
    const onHash = () => {
      const r = parseHash(location.hash);
      syncQueueWithRoute(r);
      setRoute(r);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // 切歌后更新地址栏（replaceState 不触发 hashchange，也不会重建演唱页）
  const currentId = queue.current?.videoId;
  useEffect(() => {
    if (route.page !== 'sing' || !currentId || currentId === route.videoId) return;
    history.replaceState(null, '', `#/sing/${currentId}`);
    setRoute({ page: 'sing', videoId: currentId, start: 0 });
  }, [route, currentId]);

  const startSinging = useCallback((videoId: string, start: number, meta: VideoMeta) => {
    queueStore.playNow({ videoId, ...meta });
    location.hash = `#/sing/${videoId}${start ? `?t=${start}` : ''}`;
  }, []);

  const continueSinging = useCallback(() => {
    let cur = queueStore.get().current;
    if (!cur) cur = queueStore.advance();
    if (cur) location.hash = `#/sing/${cur.videoId}`;
  }, []);

  const goHome = useCallback(() => {
    location.hash = '#/';
  }, []);

  if (route.page === 'sing' && queue.current) {
    // 不用 key：切歌时演唱页（播放器、麦克风）保持不变，只调用 loadVideoById
    return <Sing initialStart={route.start} onHome={goHome} />;
  }
  return <Home onStart={startSinging} onContinue={continueSinging} />;
}
