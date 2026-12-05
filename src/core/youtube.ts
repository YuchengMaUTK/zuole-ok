/**
 * YouTube 链接解析与 oEmbed 查询。与 UI 无关，可在任何平台复用。
 * 只做链接识别和公开 oEmbed 元数据查询，不下载、不抓取任何视频/音频。
 */

export interface ParsedVideo {
  videoId: string;
  /** 起始秒数（来自 t= / start= 参数），没有则为 0 */
  startSeconds: number;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const WATCH_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);

export function isValidVideoId(id: string): boolean {
  return VIDEO_ID_RE.test(id);
}

/** 解析 t= / start= 参数："90"、"90s"、"1m30s"、"1h2m3s" */
export function parseTimeParam(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/**
 * 解析用户粘贴的 YouTube 链接。无法识别时返回 null。
 * 支持 watch?v=、youtu.be/、m./music. 子域、/shorts/、/embed/、/live/、/v/，
 * 允许省略协议，允许 &t=、?si=、&list= 等附加参数。
 */
export function parseYouTubeUrl(input: string): ParsedVideo | null {
  if (typeof input !== 'string') return null;
  // 允许粘贴“标题 + 链接”这种分享文本：逐个片段尝试
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const parsed = parseSingleUrl(token);
    if (parsed) return parsed;
  }
  return null;
}

function parseSingleUrl(token: string): ParsedVideo | null {
  let text = token;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let id: string | null = null;

  if (SHORT_HOSTS.has(host)) {
    if (segments.length === 1) id = segments[0];
  } else if (WATCH_HOSTS.has(host)) {
    const [first, second] = segments;
    if (first === 'watch' && segments.length === 1) {
      id = url.searchParams.get('v');
    } else if (
      (first === 'shorts' || first === 'embed' || first === 'live' || first === 'v') &&
      second !== undefined &&
      segments.length === 2
    ) {
      id = second;
    }
  } else {
    return null;
  }

  if (!id || !isValidVideoId(id)) return null;

  const t = url.searchParams.get('t') ?? url.searchParams.get('start');
  let startSeconds = parseTimeParam(t);
  // 也支持 #t=1m30s 这种写法
  if (!startSeconds && url.hash.startsWith('#t=')) startSeconds = parseTimeParam(url.hash.slice(3));
  return { videoId: id, startSeconds };
}

export function canonicalWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export interface VideoMeta {
  title: string;
  author: string;
  thumbnailUrl: string;
}

export type OEmbedErrorKind = 'not-found' | 'network' | 'bad-response';

export class OEmbedError extends Error {
  constructor(
    public readonly kind: OEmbedErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'OEmbedError';
  }
}

export function oEmbedUrl(videoId: string): string {
  return `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalWatchUrl(videoId))}&format=json`;
}

/** 调用 YouTube 公开 oEmbed（无需 key）。失败时抛出带中文信息的 OEmbedError。 */
export async function fetchVideoMeta(
  videoId: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  signal?: AbortSignal,
): Promise<VideoMeta> {
  let res: Response;
  try {
    res = await fetchImpl(oEmbedUrl(videoId), { signal, credentials: 'omit' });
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    throw new OEmbedError('network', '网络连接失败，无法获取视频信息，请检查网络后重试。');
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new OEmbedError(
      'not-found',
      '这个视频不存在、已设为私享，或者作者禁止在其他网站嵌入播放，换一个伴奏视频试试。',
      res.status,
    );
  }
  if (!res.ok) {
    throw new OEmbedError('bad-response', `YouTube 暂时无法返回视频信息（HTTP ${res.status}），请稍后再试。`, res.status);
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new OEmbedError('bad-response', 'YouTube 返回的数据无法识别，请稍后再试。');
  }
  const d = data as Record<string, unknown>;
  if (typeof d.title !== 'string') {
    throw new OEmbedError('bad-response', 'YouTube 返回的数据无法识别，请稍后再试。');
  }
  return {
    title: d.title,
    author: typeof d.author_name === 'string' ? d.author_name : '',
    thumbnailUrl:
      typeof d.thumbnail_url === 'string' ? d.thumbnail_url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

/** IFrame Player onError 错误码 → 中文提示 */
export function playerErrorMessage(code: number): string {
  switch (code) {
    case 2:
      return '视频参数无效（错误码 2），请检查链接是否完整。';
    case 5:
      return '浏览器无法播放这个视频（错误码 5），可以刷新页面重试，或在 YouTube 打开。';
    case 100:
      return '视频不存在或已被删除、设为私享（错误码 100）。';
    case 101:
    case 150:
      return `视频作者不允许在其他网站嵌入播放（错误码 ${code}），请在 YouTube 打开，或换一个伴奏视频。`;
    default:
      return `播放器出错了（错误码 ${code}），请在 YouTube 打开试试。`;
  }
}
