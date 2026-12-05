import { describe, expect, it } from 'vitest';
import { cleanTitle, displayTitle } from './title';

describe('cleanTitle：只显示“歌名 · 歌手”', () => {
  const cases: Array<[string, string, string, string | null]> = [
    // [说明, 原始标题, 歌名, 歌手]
    ['歌名〈語言〉歌手〈版本〉', '月亮惹的禍〈華語〉張宇〈卡拉伴奏版〉', '月亮惹的禍', '張宇'],
    ['(版本)歌手-歌名(字幕)', '(伴奏版)張宇-雨一直下(DIY卡拉OK字幕)', '雨一直下', '張宇'],
    ['歌手 - 歌名 + 英文官方标签', 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)', 'Never Gonna Give You Up', 'Rick Astley'],
    ['【推广】歌手 - 歌名 KTV', '【KTV热门推荐】周杰倫 - 晴天 KTV', '晴天', '周杰倫'],
    ['《歌名》歌手 伴唱版', '《後來》劉若英 伴唱版', '後來', '劉若英'],
    ['歌手《歌名》[純音樂]', '鄧麗君《月亮代表我的心》[純音樂]', '月亮代表我的心', '鄧麗君'],
    ['全角括号 + 卡拉OK', '王菲 – 紅豆（卡拉OK）', '紅豆', '王菲'],
    ['Karaoke / Instrumental 英文', 'Adele - Someone Like You (Karaoke Version) [Instrumental]', 'Someone Like You', 'Adele'],
    ['竖线后面是频道推广', '張學友-吻別 | 高清MV | 經典老歌', '吻別', '張學友'],
    ['〈粵語〉+ 消音版', '陳奕迅-富士山下〈粵語〉(消音版)', '富士山下', '陳奕迅'],
    ['HD / 字幕版 裸标签', '蔡依林 - 日不落 HD 字幕版', '日不落', '蔡依林'],
    ['〈國語〉中间分隔', '甜蜜蜜〈國語〉鄧麗君', '甜蜜蜜', '鄧麗君'],
    ['ft. 保留在歌名里', 'Luis Fonsi - Despacito ft. Daddy Yankee', 'Despacito ft. Daddy Yankee', 'Luis Fonsi'],
  ];
  it.each(cases)('%s', (_desc, raw, song, artist) => {
    const r = cleanTitle(raw);
    expect(r.song).toBe(song);
    expect(r.artist).toBe(artist);
    expect(r.display).toBe(artist ? `${song} · ${artist}` : song);
  });

  it('两个指定例子的显示结果', () => {
    expect(displayTitle('月亮惹的禍〈華語〉張宇〈卡拉伴奏版〉')).toBe('月亮惹的禍 · 張宇');
    expect(displayTitle('(伴奏版)張宇-雨一直下(DIY卡拉OK字幕)')).toBe('雨一直下 · 張宇');
  });
});

describe('cleanTitle：识别不了就显示清洗后的整串，不硬拆', () => {
  it.each([
    ['只有歌名 + 标签', '晴天 (卡拉OK版)', '晴天'],
    ['英文无分隔', 'Never Gonna Give You Up Karaoke', 'Never Gonna Give You Up'],
    ['连字符在英文单词里不拆', 'Jay-Z Empire State of Mind (Official Video)', 'Jay-Z Empire State of Mind'],
    ['没有任何标签', '月亮惹的禍', '月亮惹的禍'],
    ['普通括号内容保留', '小幸運 (電影版)', '小幸運 (電影版)'],
  ])('%s', (_desc, raw, display) => {
    const r = cleanTitle(raw);
    expect(r.artist).toBeNull();
    expect(r.display).toBe(display);
  });

  it('清洗后为空时退回原始标题', () => {
    expect(cleanTitle('【KTV】(伴奏版)').display).toBe('【KTV】(伴奏版)');
    expect(cleanTitle('').display).toBe('');
  });

  it('不做繁简转换', () => {
    expect(cleanTitle('張宇-雨一直下').song).toBe('雨一直下');
    expect(cleanTitle('張宇-雨一直下').artist).toBe('張宇');
  });
});
