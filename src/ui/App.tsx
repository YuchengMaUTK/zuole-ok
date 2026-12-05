import { useCallback, useEffect, useState } from 'react';
import { isValidVideoId, parseTimeParam, type VideoMeta } from '../core/youtube';
import { Home } from './Home';
import { Sing } from './Sing';

/** 极简 hash 路由：#/ 首页，#/sing/<videoId>?t=秒 演唱页 */
type Route = { page: 'home' } | { page: 'sing'; videoId: string; start: number };

function parseHash(hash: string): Route {
  const m = /^#\/sing\/([^?]+)(?:\?(.*))?$/.exec(hash);
  if (m && isValidVideoId(m[1])) {
    const start = parseTimeParam(new URLSearchParams(m[2] ?? '').get('t'));
    return { page: 'sing', videoId: m[1], start };
  }
  return { page: 'home' };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  // 从首页带过来的元数据，避免演唱页重复请求
  const [meta, setMeta] = useState<{ videoId: string; meta: VideoMeta } | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const startSinging = useCallback((videoId: string, start: number, m: VideoMeta) => {
    setMeta({ videoId, meta: m });
    location.hash = `#/sing/${videoId}${start ? `?t=${start}` : ''}`;
  }, []);

  const goHome = useCallback(() => {
    location.hash = '#/';
  }, []);

  if (route.page === 'sing') {
    return (
      <Sing
        key={route.videoId}
        videoId={route.videoId}
        start={route.start}
        initialMeta={meta?.videoId === route.videoId ? meta.meta : null}
        onHome={goHome}
      />
    );
  }
  return <Home onStart={startSinging} />;
}
