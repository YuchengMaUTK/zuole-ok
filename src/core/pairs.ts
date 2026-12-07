/**
 * 原唱 / 伴奏配对。同一首歌的两个完整 YouTube 视频配成一对，切换时用官方播放器换视频
 * （不改动任何一个视频的音频或画面）。只存 videoId、标题和对齐用的时间差，存在本机 localStorage。
 *
 * 两个方向都存：以 videoId 为键，每一边记着自己是原唱还是伴奏、另一边是谁。
 * 时间差 offset 统一按“原唱时间 = 伴奏时间 + offset”记（秒），两边存同一个值。
 */
import { isValidVideoId } from './youtube';
import { cleanTitle } from './title';

export type Role = 'original' | 'accompaniment';

export interface PairEntry {
  /** 另一个版本的 videoId */
  partner: string;
  /** 这个 videoId 自己是原唱还是伴奏 */
  role: Role;
  /** 原唱时间 = 伴奏时间 + offset（秒） */
  offset: number;
  /** 这个 videoId 自己的原始标题（显示时会清洗） */
  title: string;
  /**
   * 这个版本自己的「伴奏」音量（IFrame setVolume 0..100）。不同上传者的视频响度差很多，
   * 所以原唱、伴奏各记各的；没调过就是 undefined，用全局默认音量。
   */
  volume?: number;
}

export type PairMap = Record<string, PairEntry>;

export const PAIRS_KEY = 'ktv.pairs.v1';
/** 设置里每按一次对齐按钮调多少秒 */
export const OFFSET_STEP = 0.5;
/** 对齐最多调到前后多少秒 */
export const MAX_OFFSET = 60;

export const otherRole = (r: Role): Role => (r === 'original' ? 'accompaniment' : 'original');
export const roleLabel = (r: Role): string => (r === 'original' ? '原唱' : '伴奏');

const round1 = (x: number) => Math.round(x * 10) / 10;
export const clampOffset = (x: number) => round1(Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, Number.isFinite(x) ? x : 0)));

/**
 * 从一个版本的进度换算到另一个版本：伴奏 → 原唱 加 offset，原唱 → 伴奏 减 offset。不会小于 0。
 */
export function mapTime(seconds: number, fromRole: Role, offset: number): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const mapped = fromRole === 'accompaniment' ? t + offset : t - offset;
  return Math.max(0, round1(mapped));
}

// ---------- 根据标题猜原唱 / 伴奏 ----------

const KARAOKE_RE =
  /伴奏|伴唱|卡拉\s*OK|karaoke|instrumental|(?<![A-Za-z])inst\.?(?![A-Za-z])|off\s*vocal|(?<![A-Za-z])MR(?![A-Za-z])|消音|去人声|去人聲|純音樂|纯音乐|KTV/i;
const ORIGINAL_RE = /原唱|(?<![A-Za-z])M\/?V(?![A-Za-z])|official|官方|music\s*video|完整版/i;

export const looksLikeKaraoke = (title: string) => KARAOKE_RE.test(title ?? '');
const looksLikeOriginal = (title: string) => !looksLikeKaraoke(title) && ORIGINAL_RE.test(title ?? '');

/**
 * 猜两个视频哪个是原唱、哪个是伴奏。current 是正在唱的，pasted 是刚粘贴的另一个版本。
 * 标题里有伴奏 / 卡拉OK / Karaoke 等标签的当伴奏；只有一边有 MV / 官方 等字样的当原唱；
 * 都猜不出来时默认“刚粘贴的是另一个版本”：正在唱的当伴奏，粘贴的当原唱（用户可以在设置里互换）。
 */
export function guessRoles(currentTitle: string, pastedTitle: string): { current: Role; pasted: Role; guessed: boolean } {
  const kc = looksLikeKaraoke(currentTitle);
  const kp = looksLikeKaraoke(pastedTitle);
  if (kc !== kp) return kc ? { current: 'accompaniment', pasted: 'original', guessed: true } : { current: 'original', pasted: 'accompaniment', guessed: true };
  const oc = looksLikeOriginal(currentTitle);
  const op = looksLikeOriginal(pastedTitle);
  if (oc !== op) return oc ? { current: 'original', pasted: 'accompaniment', guessed: true } : { current: 'accompaniment', pasted: 'original', guessed: true };
  return { current: 'accompaniment', pasted: 'original', guessed: false };
}

// ---------- 配对表的纯操作（返回新对象） ----------

/** 先拆掉这两个视频原来各自的配对，再把它们配成一对 */
export function setPair(
  map: PairMap,
  a: { videoId: string; title: string; role: Role },
  b: { videoId: string; title: string },
  offset = 0,
): PairMap {
  if (a.videoId === b.videoId) return map;
  let next = unpair(unpair(map, a.videoId), b.videoId);
  const off = clampOffset(offset);
  next = {
    ...next,
    [a.videoId]: { partner: b.videoId, role: a.role, offset: off, title: a.title },
    [b.videoId]: { partner: a.videoId, role: otherRole(a.role), offset: off, title: b.title },
  };
  return next;
}

export function unpair(map: PairMap, videoId: string): PairMap {
  const e = map[videoId];
  if (!e) return map;
  const next = { ...map };
  delete next[videoId];
  if (next[e.partner]?.partner === videoId) delete next[e.partner];
  return next;
}

export function getPair(map: PairMap, videoId: string): PairEntry | null {
  const e = map[videoId];
  if (!e) return null;
  const p = map[e.partner];
  // 只认两边一致的配对
  return p && p.partner === videoId && p.role !== e.role ? e : null;
}

/** 互换这一对里谁是原唱、谁是伴奏（时间差反过来） */
export function swapRoles(map: PairMap, videoId: string): PairMap {
  const e = getPair(map, videoId);
  if (!e) return map;
  const p = map[e.partner];
  const off = clampOffset(-e.offset);
  return {
    ...map,
    [videoId]: { ...e, role: p.role, offset: off },
    [e.partner]: { ...p, role: e.role, offset: off },
  };
}

export const clampVolume = (v: number) => Math.round(Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0)));

/** 只改这一个版本的音量，另一个版本不动 */
export function setVersionVolume(map: PairMap, videoId: string, volume: number): PairMap {
  const e = getPair(map, videoId);
  if (!e) return map;
  const v = clampVolume(volume);
  if (e.volume === v) return map;
  return { ...map, [videoId]: { ...e, volume: v } };
}

/** 这个视频该用的音量：配好对且调过的用它自己的，否则用全局默认值 */
export function versionVolume(map: PairMap, videoId: string, fallback: number): number {
  const v = getPair(map, videoId)?.volume;
  return typeof v === 'number' ? v : fallback;
}

export function setOffset(map: PairMap, videoId: string, offset: number): PairMap {
  const e = getPair(map, videoId);
  if (!e) return map;
  const off = clampOffset(offset);
  return { ...map, [videoId]: { ...e, offset: off }, [e.partner]: { ...map[e.partner], offset: off } };
}

/**
 * 一对歌共用的显示标题：两边各自清洗，优先认出了歌手的，再取短的（伴奏版标题通常带更多杂字，
 * 但清洗后两边都应是“歌名 · 歌手”）。没有配对时就是这一个视频清洗后的标题。
 */
export function pairDisplayTitle(map: PairMap, videoId: string, fallbackTitle: string): string {
  const e = getPair(map, videoId);
  const own = cleanTitle(fallbackTitle || e?.title || '');
  if (!e) return own.display;
  const other = cleanTitle(map[e.partner].title);
  const cands = [own, other].filter((c) => c.display);
  if (cands.length === 0) return '';
  cands.sort((x, y) => Number(!!y.artist) - Number(!!x.artist) || x.display.length - y.display.length);
  return cands[0].display;
}

// ---------- 持久化 ----------

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function deserializePairs(raw: string | null | undefined): PairMap {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: PairMap = {};
    for (const [id, e] of Object.entries(v as Record<string, unknown>)) {
      if (!isValidVideoId(id) || !e || typeof e !== 'object') continue;
      const o = e as Record<string, unknown>;
      if (typeof o.partner !== 'string' || !isValidVideoId(o.partner) || o.partner === id) continue;
      if (o.role !== 'original' && o.role !== 'accompaniment') continue;
      out[id] = {
        partner: o.partner,
        role: o.role,
        offset: clampOffset(typeof o.offset === 'number' ? o.offset : 0),
        title: typeof o.title === 'string' ? o.title : '',
        ...(typeof o.volume === 'number' && Number.isFinite(o.volume) ? { volume: clampVolume(o.volume) } : {}),
      };
    }
    // 去掉单边的残缺配对
    for (const id of Object.keys(out)) if (!getPair(out, id)) delete out[id];
    return out;
  } catch {
    return {};
  }
}

export function loadPairs(storage: StorageLike | null = defaultStorage()): PairMap {
  if (!storage) return {};
  try {
    return deserializePairs(storage.getItem(PAIRS_KEY));
  } catch {
    return {};
  }
}

export function savePairs(map: PairMap, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PAIRS_KEY, JSON.stringify(map));
  } catch {
    // 隐私模式或配额满时忽略
  }
}
