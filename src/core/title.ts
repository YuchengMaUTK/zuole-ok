/**
 * 视频标题清洗：界面上只显示“歌名 · 歌手”。原始标题仍保存在数据里（悬停可见）。
 * 只做字符串处理，不做繁简转换。识别不了歌名/歌手时显示清洗后的整串，不硬拆。
 */

export interface CleanTitle {
  song: string;
  artist: string | null;
  /** 界面显示用：“歌名 · 歌手”或清洗后的整串 */
  display: string;
}

/** 括号里出现这些词就整段去掉（含语言标签、版本标签、官方视频标签等） */
const TAG_WORDS = [
  'DIY\\s*卡拉\\s*OK\\s*字幕',
  '卡拉伴奏版',
  '卡拉\\s*OK',
  '伴奏版',
  '伴唱版',
  '伴奏',
  '伴唱',
  '純音樂',
  '纯音乐',
  '消音版',
  '消音',
  '導唱',
  '导唱',
  '字幕版',
  '字幕',
  '動態歌詞',
  '动态歌词',
  '歌詞版',
  '歌词版',
  '歌詞',
  '歌词',
  '高清',
  '高音質',
  '高音质',
  '無損',
  '无损',
  '官方',
  '完整版',
  '華語',
  '华语',
  '國語',
  '国语',
  '粵語',
  '粤语',
  '台語',
  '台语',
  '閩南語',
  '闽南语',
  '[A-Z]*KTV',
  'Karaoke',
  'Instrumental',
  'Lyrics?',
  'Official',
  'Music\\s*Video',
  'Video',
  'Audio',
  'Remaster(?:ed)?',
  'M/?V',
  'HD',
  'HQ',
  '4K',
  '(?<![A-Za-z])(?:ft|feat|featuring)(?![A-Za-z])',
  'Soundtrack',
  '(?<![A-Za-z])OST(?![A-Za-z])',
  '主[題题]曲',
  '插曲',
  '片[頭头尾]曲',
  '\\d{3,4}p',
];
const TAG_IN_BRACKET = new RegExp(`(?:${TAG_WORDS.join('|')})`, 'i');

/** 括号外直接出现也去掉的标签（较明确的那些） */
const BARE_TAGS = [
  'DIY\\s*卡拉\\s*OK\\s*字幕',
  '卡拉伴奏版',
  '卡拉\\s*OK',
  '伴奏版',
  '伴唱版',
  '純音樂',
  '纯音乐',
  '消音版',
  '字幕版',
  '高清',
  '[A-Z]*KTV',
  'Karaoke',
  'Instrumental',
  'Lyrics',
  'M/?V',
  'HD',
];
const BARE_TAG_RE = new RegExp(`(?<![A-Za-z])(?:${BARE_TAGS.join('|')})(?![A-Za-z])`, 'gi');

const DASH_STOP = `\\s[-–—－~～]\\s|[-–—－](?=\\p{Script=Han})|(?<=\\p{Script=Han})[-–—－]`;
const FEAT_RE = new RegExp(
  `\\s*(?<![A-Za-z])(?:ft\\.?|feat\\.?|featuring)\\s+(?:(?!${DASH_STOP})[^\\u0001()（）\\[\\]〈〉<>「」『』〔〕|｜《》])*`,
  'giu',
);
const SOUNDTRACK_RE = /(?<![A-Za-z])(?:Soundtrack|OST)(?![A-Za-z])|主[題题]曲|插曲|片[頭头尾]曲/i;

/** 各种括号：开 → 闭 */
const BRACKETS: Array<[string, string]> = [
  ['(', ')'],
  ['（', '）'],
  ['[', ']'],
  ['〈', '〉'],
  ['<', '>'],
  ['「', '」'],
  ['『', '』'],
  ['〔', '〕'],
];

/** 被去掉的括号留下的分隔标记（用来识别“歌名〈…〉歌手”） */
const MARK = '\u0001';
const EDGE_JUNK = /^[\s\u0001\-–—－|｜/·・:：,，.。~～_*★☆♪♫#]+|[\s\u0001\-–—－|｜/·・:：,，.。~～_*★☆♪♫#]+$/g;
const HAN = '\\p{Script=Han}';
/** 歌手-歌名 的分隔：两边有空格，或者紧挨着中文 */
const DASH_RE = new RegExp(`\\s+[-–—－~～]\\s+|(?<=[${HAN}])\\s*[-–—－]\\s*|\\s*[-–—－]\\s*(?=[${HAN}])`, 'u');

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tidy(s: string): string {
  return s.replace(/\u0001+/g, ' ').replace(/\s+/g, ' ').replace(EDGE_JUNK, '').trim();
}

function stripTags(raw: string): string {
  let s = raw;
  // 【】里的一律视为推广文字
  s = s.replace(/【[^】]*】/g, MARK);
  for (const [open, close] of BRACKETS) {
    const re = new RegExp(`${escapeRe(open)}([^${escapeRe(open)}${escapeRe(close)}]*)${escapeRe(close)}`, 'g');
    s = s.replace(re, (whole, inner: string) => (TAG_IN_BRACKET.test(inner) || !inner.trim() ? MARK : whole));
  }
  s = s.replace(BARE_TAG_RE, MARK);
  // 合作歌手（ft. / feat.）不显示：一直去掉到下一个括号、分隔号或“歌手 - 歌名”的连字符为止
  s = s.replace(FEAT_RE, MARK);
  // 去掉的标签后面跟着的电影原声说明，例如 “[Official Video] Furious 7 Soundtrack”
  s = s
    .split(MARK)
    .filter((seg, i) => i === 0 || !SOUNDTRACK_RE.test(seg))
    .join(MARK);
  // “|”后面通常是频道 / 推广，只保留第一段有内容的
  const parts = s.split(/\s*[|｜]\s*/).filter((p) => tidy(p));
  s = parts[0] ?? '';
  return s.replace(/\s+/g, ' ').replace(EDGE_JUNK, '');
}

const shortName = (s: string) => s.length > 0 && s.length <= 24;

export function cleanTitle(raw: string): CleanTitle {
  const original = (raw ?? '').trim();
  const s = stripTags(original);
  const whole = tidy(s);
  const fallback = (text: string): CleanTitle => ({ song: text, artist: null, display: text });
  if (!whole) return fallback(original);

  // 《歌名》歌手 / 歌手《歌名》
  const book = /《([^》]+)》/.exec(s);
  if (book) {
    const song = tidy(book[1]);
    const artist = tidy(s.replace(book[0], ' '));
    if (song) return make(song, shortName(artist) ? artist : null);
  }

  // 歌手 - 歌名
  const dash = DASH_RE.exec(s);
  if (dash) {
    const artist = tidy(s.slice(0, dash.index));
    const song = tidy(s.slice(dash.index + dash[0].length));
    if (artist && song && shortName(artist)) return make(song, artist);
  }

  // 歌名〈華語〉歌手（去掉的括号把歌名和歌手隔开）
  const segs = s.split(/\s*\u0001+\s*/).map(tidy).filter(Boolean);
  if (segs.length === 2 && segs[1].length <= 12 && !/\s/.test(segs[1]) && new RegExp(HAN, 'u').test(segs[1])) {
    return make(segs[0], segs[1]);
  }

  return fallback(whole);
}

function make(song: string, artist: string | null): CleanTitle {
  return { song, artist, display: artist ? `${song} · ${artist}` : song };
}

/** 便捷函数：界面显示用的标题 */
export function displayTitle(raw: string): string {
  return cleanTitle(raw).display;
}
