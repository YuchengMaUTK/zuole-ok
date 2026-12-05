import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalWatchUrl, fetchVideoMeta, OEmbedError, playerErrorMessage, type VideoMeta } from '../core/youtube';
import { loadYouTubeApi, PlayerState, playerStateLabel, type YTPlayer } from './youtubeApi';
import { formatTime } from './format';
import { isIpHost } from '../core/origin';
import { MicPanel } from './MicPanel';
import { loadSettings, saveSettings, type MixerSettings } from '../core/settings';

interface Props {
  videoId: string;
  start: number;
  initialMeta: VideoMeta | null;
  onHome: () => void;
}

export function Sing({ videoId, start, initialMeta, onHome }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [meta, setMeta] = useState<VideoMeta | null>(initialMeta);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [state, setState] = useState<number | null>(null);
  const [time, setTime] = useState({ current: 0, duration: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [settings, setSettings] = useState<MixerSettings>(() => loadSettings());
  const accVolumeRef = useRef(settings.accompanimentVolume);
  const lastLocalVolumeChange = useRef(0);

  useEffect(() => saveSettings(settings), [settings]);

  const onAccompanimentVolume = useCallback((v: number) => {
    accVolumeRef.current = v;
    lastLocalVolumeChange.current = Date.now();
    setSettings((s) => ({ ...s, accompanimentVolume: v }));
    playerRef.current?.setVolume(v);
  }, []);

  // 直接打开演唱页链接时补充获取标题
  useEffect(() => {
    if (meta) return;
    const ac = new AbortController();
    fetchVideoMeta(videoId, undefined, ac.signal)
      .then((m) => !ac.signal.aborted && setMeta(m))
      .catch((err) => {
        if (ac.signal.aborted) return;
        setMetaError(err instanceof OEmbedError ? err.message : null);
      });
    return () => ac.abort();
  }, [videoId, meta]);

  // 创建官方 IFrame 播放器
  useEffect(() => {
    let cancelled = false;
    let player: YTPlayer | null = null;
    const host = document.createElement('div');
    mountRef.current?.appendChild(host);
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        player = new YT.Player(host, {
          videoId,
          width: '100%',
          height: '100%',
          host: 'https://www.youtube.com',
          playerVars: {
            autoplay: 1,
            start: Math.floor(start),
            playsinline: 1,
            rel: 0,
            fs: 1,
            origin: location.origin,
          },
          events: {
            onReady: (e) => {
              playerRef.current = e.target;
              // 仅开发模式：方便在控制台检查 __ktvPlayer.getPlayerState() / getCurrentTime()
              if (import.meta.env.DEV) (window as unknown as { __ktvPlayer?: YTPlayer }).__ktvPlayer = e.target;
              e.target.setVolume(accVolumeRef.current);
              e.target.playVideo();
            },
            onStateChange: (e) => {
              setState(e.data);
              if (e.data === PlayerState.PLAYING) setPlayerError(null);
            },
            onError: (e) => {
              let msg = playerErrorMessage(e.data);
              if ((e.data === 150 || e.data === 101) && isIpHost(location.hostname)) {
                msg += `（提示：当前用 IP 地址 ${location.hostname} 打开，部分视频只允许从域名嵌入，试试用 http://localhost:${location.port} 打开）`;
              }
              setPlayerError(msg);
            },
          },
        });
      })
      .catch((err: Error) => !cancelled && setPlayerError(err.message));
    return () => {
      cancelled = true;
      playerRef.current = null;
      try {
        player?.destroy();
      } catch {
        // ignore
      }
      host.remove();
      mountRef.current?.replaceChildren();
    };
  }, [videoId, start]);

  // 播放状态读数（放在播放器下方，不遮挡视频）
  useEffect(() => {
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getPlayerState !== 'function') return;
      setState(p.getPlayerState());
      setTime({ current: p.getCurrentTime() || 0, duration: p.getDuration() || 0 });
      // 用户在 YouTube 自带控件里调了音量时同步滑杆（刚拖过滑杆的 1.5 秒内不同步，避免回跳）
      const vol = Date.now() - lastLocalVolumeChange.current > 1500 ? p.getVolume?.() : undefined;
      if (typeof vol === 'number' && Number.isFinite(vol) && Math.round(vol) !== accVolumeRef.current) {
        accVolumeRef.current = Math.round(vol);
        setSettings((s) => ({ ...s, accompanimentVolume: Math.round(vol) }));
      }
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const playing = state === PlayerState.PLAYING || state === PlayerState.BUFFERING;

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.getPlayerState() === PlayerState.PLAYING) p.pauseVideo();
    else p.playVideo();
  }, []);

  const restart = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    p.seekTo(Math.floor(start), true);
    p.playVideo();
  }, [start]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const goHome = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onHome();
  }, [onHome]);

  return (
    <div className={`sing${isFullscreen ? ' is-fullscreen' : ''}`} ref={rootRef}>
      <div className="player-area">
        <div className="player" ref={mountRef} />
      </div>

      <div className="controls">
        <div className="controls-row">
          <button className="btn" onClick={togglePlay} disabled={!playerRef.current && state === null}>
            {playing ? '暂停' : '继续'}
          </button>
          <button className="btn" onClick={restart}>
            重唱
          </button>
          <button className="btn" onClick={toggleFullscreen}>
            {isFullscreen ? '退出全屏' : '全屏'}
          </button>
          <button className="btn" onClick={goHome}>
            返回首页
          </button>
          <div className="now-playing" title={meta?.title}>
            <span className="now-title">{meta ? meta.title : metaError ? '（无法获取标题）' : '加载中…'}</span>
            {meta?.author && <span className="now-author"> · {meta.author}</span>}
          </div>
          <div className="status" data-testid="player-status" data-state={state ?? ''}>
            {playerStateLabel(state)} {formatTime(time.current)} / {formatTime(time.duration)}
          </div>
        </div>

        {(playerError || metaError) && (
          <div className="notice notice-error">
            {playerError ?? metaError}{' '}
            <a href={canonicalWatchUrl(videoId)} target="_blank" rel="noopener noreferrer">
              在 YouTube 打开
            </a>
          </div>
        )}

        <MicPanel settings={settings} setSettings={setSettings} onAccompanimentVolume={onAccompanimentVolume} />
      </div>
    </div>
  );
}
