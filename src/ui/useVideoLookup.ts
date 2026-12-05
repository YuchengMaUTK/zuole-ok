import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchVideoMeta, OEmbedError, parseYouTubeUrl, type ParsedVideo, type VideoMeta } from '../core/youtube';

export type LookupState =
  | { kind: 'idle' }
  | { kind: 'loading'; input: string }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; input: string; parsed: ParsedVideo; meta: VideoMeta };

export interface LookupResult {
  parsed: ParsedVideo;
  meta: VideoMeta;
}

/** 链接识别 + oEmbed 确认信息（首页和演唱页“点歌”输入框共用） */
export function useVideoLookup() {
  const [state, setState] = useState<LookupState>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const recognize = useCallback(async (value: string): Promise<LookupResult | null> => {
    const trimmed = value.trim();
    if (!trimmed) {
      setState({ kind: 'error', message: '请先粘贴一个 YouTube 链接。' });
      return null;
    }
    const parsed = parseYouTubeUrl(trimmed);
    if (!parsed) {
      setState({
        kind: 'error',
        message: '没认出这个链接，请粘贴 YouTube 视频链接。',
      });
      return null;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ kind: 'loading', input: trimmed });
    try {
      const meta = await fetchVideoMeta(parsed.videoId, undefined, ac.signal);
      if (ac.signal.aborted) return null;
      setState({ kind: 'ready', input: trimmed, parsed, meta });
      return { parsed, meta };
    } catch (err) {
      if (ac.signal.aborted) return null;
      setState({
        kind: 'error',
        message: err instanceof OEmbedError ? err.message : '暂时查不到这首歌的信息，请稍后再试。',
      });
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setState({ kind: 'idle' });
  }, []);

  return { state, recognize, reset };
}
