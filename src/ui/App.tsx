import { useCallback, useEffect, useState } from 'react';
import { isValidVideoId, parseTimeParam, type VideoMeta } from '../core/youtube';
import { keepSingMounted } from '../core/session';
import { Home } from './Home';
import { Sing } from './Sing';
import { ErrorBoundary } from './ErrorBoundary';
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
  queueStore.playNow({ videoId: r.videoId, title: '', author: '', thumbnailUrl: thumbFor(r.videoId) }, r.start);
}

export function App() {
  const [route, setRoute] = useState<Route>(() => {
    const r = parseHash(location.hash);
    syncQueueWithRoute(r);
    return r;
  });
  const queue = useQueue();
  const [singMounted, setSingMounted] = useState(false);
  const mountSing = keepSingMounted(singMounted, route.page, !!queue.current);
  if (mountSing !== singMounted) setSingMounted(mountSing);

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
    queueStore.playNow({ videoId, ...meta }, start);
    location.hash = `#/sing/${videoId}${start ? `?t=${start}` : ''}`;
  }, []);

  const continueSinging = useCallback(() => {
    const cur = queueStore.continueSinging();
    if (cur) location.hash = `#/sing/${cur.videoId}`;
  }, []);

  const goHome = useCallback(() => {
    location.hash = '#/';
  }, []);

  // 出错后回首页：整页重新加载，从干净状态开始
  const reloadHome = useCallback(() => {
    location.hash = '#/';
    location.reload();
  }, []);

  const onSing = route.page === 'sing' && !!queue.current;
  return (
    <>
      {/* 演唱页进入后一直挂载：回首页只隐藏并暂停，播放器和麦克风保持不变 */}
      {mountSing && (
        <ErrorBoundary onHome={reloadHome}>
          <Sing active={onSing} onHome={goHome} />
        </ErrorBoundary>
      )}
      {!onSing && <Home onStart={startSinging} onContinue={continueSinging} />}
    </>
  );
}
