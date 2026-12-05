import { describe, expect, it, vi } from 'vitest';
import {
  OEmbedError,
  fetchVideoMeta,
  isValidVideoId,
  oEmbedUrl,
  parseTimeParam,
  parseYouTubeUrl,
  playerErrorMessage,
} from './youtube';

const ID = 'mNKW_JjGnNQ';

describe('parseYouTubeUrl - 合法格式', () => {
  const cases: Array<[string, number]> = [
    [`https://www.youtube.com/watch?v=${ID}`, 0],
    [`http://www.youtube.com/watch?v=${ID}`, 0],
    [`https://youtube.com/watch?v=${ID}`, 0],
    [`www.youtube.com/watch?v=${ID}`, 0],
    [`youtube.com/watch?v=${ID}`, 0],
    [`https://m.youtube.com/watch?v=${ID}`, 0],
    [`https://music.youtube.com/watch?v=${ID}&feature=share`, 0],
    [`https://www.youtube.com/watch?v=${ID}&t=90`, 90],
    [`https://www.youtube.com/watch?v=${ID}&t=90s`, 90],
    [`https://www.youtube.com/watch?v=${ID}&t=1m30s`, 90],
    [`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`, 3723],
    [`https://www.youtube.com/watch?t=42&v=${ID}`, 42],
    [`https://www.youtube.com/watch?v=${ID}&list=PL1234567890&index=3`, 0],
    [`https://www.youtube.com/watch?v=${ID}&si=AbCdEfGh12345`, 0],
    [`https://www.youtube.com/watch?v=${ID}#t=1m`, 60],
    [`https://youtu.be/${ID}`, 0],
    [`youtu.be/${ID}`, 0],
    [`https://youtu.be/${ID}?si=AbCdEfGh12345`, 0],
    [`https://youtu.be/${ID}?t=15`, 15],
    [`https://youtu.be/${ID}?si=xyz&t=2m`, 120],
    [`https://www.youtube.com/shorts/${ID}`, 0],
    [`https://youtube.com/shorts/${ID}?si=AbCdEfGh12345`, 0],
    [`https://m.youtube.com/shorts/${ID}`, 0],
    [`https://www.youtube.com/embed/${ID}`, 0],
    [`https://www.youtube.com/embed/${ID}?start=30&autoplay=1`, 30],
    [`https://www.youtube-nocookie.com/embed/${ID}`, 0],
    [`https://www.youtube.com/live/${ID}?si=abc`, 0],
    [`  https://www.youtube.com/watch?v=${ID}  \n`, 0],
    [`HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`, 0],
    [`张宇《月亮惹的祸》卡拉伴奏版 https://youtu.be/${ID}?si=abc`, 0],
  ];
  it.each(cases)('%s', (input, start) => {
    expect(parseYouTubeUrl(input)).toEqual({ videoId: ID, startSeconds: start });
  });

  it('ID 中的 - 和 _ 保留大小写', () => {
    expect(parseYouTubeUrl('https://youtu.be/a-B_c1D2e3F')?.videoId).toBe('a-B_c1D2e3F');
  });
});

describe('parseYouTubeUrl - 非法输入', () => {
  const bad = [
    '',
    '   ',
    'hello world',
    '这不是链接',
    '%%%@@@!!!',
    ID, // 只有 ID 不算链接
    `https://vimeo.com/${ID}`,
    `https://www.notyoutube.com/watch?v=${ID}`,
    `https://youtube.com.evil.com/watch?v=${ID}`,
    `https://evil.com/?u=https://youtu.be/${ID}`,
    `https://www.youtube.com/watch?v=mNKW_JjGnN`, // 10 位
    `https://www.youtube.com/watch?v=mNKW_JjGnNQQ`, // 12 位
    `https://youtu.be/mNKW_JjG`,
    `https://youtu.be/mNKW_JjG!NQ`, // 非法字符
    `https://www.youtube.com/watch?x=${ID}`,
    `https://www.youtube.com/watch`,
    `https://www.youtube.com/`,
    `https://www.youtube.com/channel/UC1234567890123456789012`,
    `https://www.youtube.com/shorts/`,
    `https://www.youtube.com/@KaraokeForever`,
    `https://youtu.be/${ID}/extra`,
    `ftp://youtube.com/watch?v=${ID}`,
    `javascript:alert(1)//youtu.be/${ID}`,
    `https://user:pass@youtu.be/${ID}`,
  ];
  it.each(bad)('拒绝 %j', (input) => {
    expect(parseYouTubeUrl(input)).toBeNull();
  });

  it('非字符串返回 null', () => {
    expect(parseYouTubeUrl(undefined as unknown as string)).toBeNull();
    expect(parseYouTubeUrl(123 as unknown as string)).toBeNull();
  });
});

describe('辅助函数', () => {
  it('isValidVideoId', () => {
    expect(isValidVideoId(ID)).toBe(true);
    expect(isValidVideoId('short')).toBe(false);
    expect(isValidVideoId('')).toBe(false);
  });
  it('parseTimeParam', () => {
    expect(parseTimeParam(null)).toBe(0);
    expect(parseTimeParam('abc')).toBe(0);
    expect(parseTimeParam('5m')).toBe(300);
    expect(parseTimeParam('1h')).toBe(3600);
  });
  it('oEmbedUrl 正确编码', () => {
    expect(oEmbedUrl(ID)).toBe(
      'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DmNKW_JjGnNQ&format=json',
    );
  });
  it('playerErrorMessage 是给用户看的短句，不含错误码和技术名词', () => {
    for (const code of [2, 5, 100, 101, 150, 999]) {
      const msg = playerErrorMessage(code);
      expect(msg).not.toMatch(/\d/);
      expect(msg).not.toMatch(/嵌入|错误码|iframe|api/i);
      expect(msg.length).toBeLessThanOrEqual(16);
    }
    expect(playerErrorMessage(150)).toBe('这首歌不能在这里播放');
    expect(playerErrorMessage(101)).toBe('这首歌不能在这里播放');
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('fetchVideoMeta', () => {
  it('成功时返回标题、频道、缩略图', async () => {
    const f = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        title: '月亮惹的祸〈華語〉張宇〈卡拉伴奏版〉',
        author_name: 'KaraOK4Ever',
        thumbnail_url: 'https://i.ytimg.com/vi/mNKW_JjGnNQ/hqdefault.jpg',
      }),
    );
    const meta = await fetchVideoMeta(ID, f);
    expect(f).toHaveBeenCalledWith(oEmbedUrl(ID), expect.objectContaining({ credentials: 'omit' }));
    expect(meta).toEqual({
      title: '月亮惹的祸〈華語〉張宇〈卡拉伴奏版〉',
      author: 'KaraOK4Ever',
      thumbnailUrl: 'https://i.ytimg.com/vi/mNKW_JjGnNQ/hqdefault.jpg',
    });
  });

  it.each([401, 403, 404])('HTTP %i → not-found 中文提示', async (status) => {
    const f = vi.fn().mockResolvedValue(new Response('Unauthorized', { status }));
    const err = await fetchVideoMeta(ID, f).catch((e) => e);
    expect(err).toBeInstanceOf(OEmbedError);
    expect(err.kind).toBe('not-found');
    expect(err.message).toMatch(/找不到|不能/);
  });

  it('网络错误 → network 中文提示', async () => {
    const f = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await fetchVideoMeta(ID, f).catch((e) => e);
    expect(err.kind).toBe('network');
    expect(err.message).toContain('网络');
  });

  it('500 → bad-response', async () => {
    const f = vi.fn().mockResolvedValue(new Response('oops', { status: 500 }));
    const err = await fetchVideoMeta(ID, f).catch((e) => e);
    expect(err.kind).toBe('bad-response');
  });

  it('非 JSON → bad-response', async () => {
    const f = vi.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
    const err = await fetchVideoMeta(ID, f).catch((e) => e);
    expect(err.kind).toBe('bad-response');
  });

  it('缺少缩略图时用默认缩略图', async () => {
    const f = vi.fn().mockResolvedValue(jsonResponse(200, { title: 't' }));
    const meta = await fetchVideoMeta(ID, f);
    expect(meta.thumbnailUrl).toContain(ID);
    expect(meta.author).toBe('');
  });

  it('AbortError 原样抛出', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const f = vi.fn().mockRejectedValue(abort);
    await expect(fetchVideoMeta(ID, f)).rejects.toBe(abort);
  });
});
