/** 加载 YouTube 官方 IFrame Player API（https://developers.google.com/youtube/iframe_api_reference）。 */

export interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  /** 在同一个播放器里换视频（不重建 iframe） */
  loadVideoById(opts: { videoId: string; startSeconds?: number }): void;
  /** 换视频但不自动播放（暂停时切换版本用） */
  cueVideoById(opts: { videoId: string; startSeconds?: number }): void;
  getVideoData?(): { video_id?: string; title?: string };
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  setVolume(volume: number): void;
  getVolume(): number;
  isMuted(): boolean;
  unMute(): void;
  destroy(): void;
}

export interface YTPlayerOptions {
  videoId: string;
  width?: string | number;
  height?: string | number;
  host?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: { target: YTPlayer }) => void;
    onStateChange?: (e: { data: number; target: YTPlayer }) => void;
    onError?: (e: { data: number; target: YTPlayer }) => void;
    /** 浏览器拦下了自动播放或脚本播放（https://developers.google.com/youtube/iframe_api_reference#onAutoplayBlocked） */
    onAutoplayBlocked?: (e: { target: YTPlayer }) => void;
  };
}

export interface YTNamespace {
  Player: new (el: HTMLElement | string, opts: YTPlayerOptions) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const PlayerState = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export function playerStateLabel(state: number | null): string {
  switch (state) {
    case PlayerState.UNSTARTED:
      return '未开始';
    case PlayerState.ENDED:
      return '已结束';
    case PlayerState.PLAYING:
      return '播放中';
    case PlayerState.PAUSED:
      return '已暂停';
    case PlayerState.BUFFERING:
      return '缓冲中';
    case PlayerState.CUED:
      return '已就绪';
    default:
      return '加载中';
  }
}

let loading: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise<YTNamespace>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('YouTube 播放器加载失败，请检查网络后重试。'));
    };
    document.head.appendChild(script);
  });
  return loading;
}
