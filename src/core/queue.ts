/**
 * 已点列表（排队）。纯函数、与 UI 无关，所有操作都返回新的状态对象，不修改入参。
 * 持久化只保存 videoId 和 oEmbed 拿到的标题、频道、缩略图地址。
 */

import { isValidVideoId, type VideoMeta } from './youtube';

export interface QueueSong extends VideoMeta {
  videoId: string;
}

/** 列表中的一项。key 只在内存中区分同一首歌被点了多次，不持久化。 */
export interface QueueItem extends QueueSong {
  key: string;
  /** 从第几秒开始唱（来自链接里的 t= 参数，只对这一项生效，不持久化） */
  start?: number;
}

export interface QueueState {
  /** 正在唱（没有则为 null） */
  current: QueueItem | null;
  /** 已点、待唱（第 0 项就是“下一首”） */
  upcoming: QueueItem[];
  /** 当前这首已经唱完（或出错）且已点列表为空：停在当前画面 */
  finished: boolean;
}

export const EMPTY_QUEUE: QueueState = { current: null, upcoming: [], finished: false };

let keySeq = 0;
export function makeItem(song: QueueSong, start = 0): QueueItem {
  keySeq += 1;
  return {
    ...(start > 0 ? { start } : {}),
    key: `q${Date.now().toString(36)}-${keySeq}`,
    videoId: song.videoId,
    title: song.title,
    author: song.author,
    thumbnailUrl: song.thumbnailUrl,
  };
}

/** 是否“正在唱”：有当前歌且还没唱完 */
export function isSinging(s: QueueState): boolean {
  return s.current !== null && !s.finished;
}

/** 正在唱的 + 待唱的 */
export function totalCount(s: QueueState): number {
  return (s.current ? 1 : 0) + s.upcoming.length;
}

/** 首页 / 已点列表的“已点 N 首”：只算待唱的，不算正在唱的那首 */
export function upcomingCount(s: QueueState): number {
  return s.upcoming.length;
}

/** 加到已点列表末尾。当前没有歌时直接成为正在唱。 */
export function enqueue(s: QueueState, song: QueueSong): QueueState {
  const item = makeItem(song);
  if (!s.current) return { current: item, upcoming: s.upcoming, finished: false };
  return { ...s, upcoming: [...s.upcoming, item] };
}

/** 立即唱这首（替换正在唱，已点列表不变） */
export function playNow(s: QueueState, song: QueueSong, start = 0): QueueState {
  return { current: makeItem(song, start), upcoming: s.upcoming, finished: false };
}

export function remove(s: QueueState, key: string): QueueState {
  const upcoming = s.upcoming.filter((i) => i.key !== key);
  return upcoming.length === s.upcoming.length ? s : { ...s, upcoming };
}

/** 置顶：作为下一首 */
export function moveToTop(s: QueueState, key: string): QueueState {
  const idx = s.upcoming.findIndex((i) => i.key === key);
  return idx <= 0 ? s : moveTo(s, idx, 0);
}

/** 上移（delta=-1）/ 下移（delta=1） */
export function moveBy(s: QueueState, key: string, delta: number): QueueState {
  const idx = s.upcoming.findIndex((i) => i.key === key);
  if (idx < 0) return s;
  return moveTo(s, idx, idx + delta);
}

/** 把 from 位置的项移到 to 位置（拖动排序用），越界会被夹到边界 */
export function moveTo(s: QueueState, from: number, to: number): QueueState {
  const n = s.upcoming.length;
  if (from < 0 || from >= n) return s;
  const target = Math.max(0, Math.min(n - 1, to));
  if (target === from) return s;
  const upcoming = s.upcoming.slice();
  const [item] = upcoming.splice(from, 1);
  upcoming.splice(target, 0, item);
  return { ...s, upcoming };
}

export function peekNext(s: QueueState): QueueItem | null {
  return s.upcoming[0] ?? null;
}

/**
 * 切到下一首（唱完、点“切歌”、或当前这首报错跳过都用它）。
 * 已点为空时：正在唱保持不变（停在当前画面），finished=true，返回 next=null。
 */
export function advance(s: QueueState): { state: QueueState; next: QueueItem | null } {
  const [next, ...rest] = s.upcoming;
  if (!next) return { state: s.finished ? s : { ...s, finished: true }, next: null };
  return { state: { current: next, upcoming: rest, finished: false }, next };
}

/**
 * 正在唱的这首播放报错（101/150 禁止嵌入、100 不存在等）后跳过。
 * 只有在出错的仍然是正在唱的这首时才跳，防止延迟触发的跳过误跳了用户已经手动切过去的歌。
 */
export function skipFailed(
  s: QueueState,
  failedKey: string,
): { state: QueueState; next: QueueItem | null; skipped: boolean } {
  if (!s.current || s.current.key !== failedKey) return { state: s, next: null, skipped: false };
  return { ...advance(s), skipped: true };
}

/** 唱完后又按了重唱/继续：重新算作“正在唱” */
export function markPlaying(s: QueueState): QueueState {
  return s.finished ? { ...s, finished: false } : s;
}

/** 补全正在唱的标题等信息（直接打开演唱页链接时，oEmbed 晚一点才回来） */
export function updateCurrentMeta(s: QueueState, videoId: string, meta: VideoMeta): QueueState {
  if (!s.current || s.current.videoId !== videoId) return s;
  return { ...s, current: { ...s.current, ...meta, videoId } };
}

/**
 * 把正在唱或已点里的某一项换成同一首歌的另一个版本（原唱 ⇄ 伴奏）。
 * key 不变：已点顺序、“正在唱”都不变，只是播放的 videoId 换了，刷新后也记得是哪个版本。
 */
export function switchVersion(s: QueueState, key: string, song: QueueSong): QueueState {
  const swap = (i: QueueItem): QueueItem => {
    const { start: _drop, ...rest } = i;
    return { ...rest, videoId: song.videoId, title: song.title, author: song.author, thumbnailUrl: song.thumbnailUrl };
  };
  if (s.current?.key === key) return s.current.videoId === song.videoId ? s : { ...s, current: swap(s.current) };
  const idx = s.upcoming.findIndex((i) => i.key === key);
  if (idx < 0 || s.upcoming[idx].videoId === song.videoId) return s;
  const upcoming = s.upcoming.slice();
  upcoming[idx] = swap(upcoming[idx]);
  return { ...s, upcoming };
}

// ---------- 持久化 ----------

export const QUEUE_STORAGE_KEY = 'ktv.queue.v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

interface StoredQueue {
  current: QueueSong | null;
  upcoming: QueueSong[];
}

function toSong(i: QueueSong): QueueSong {
  return { videoId: i.videoId, title: i.title, author: i.author, thumbnailUrl: i.thumbnailUrl };
}

function parseSong(v: unknown): QueueSong | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.videoId !== 'string' || !isValidVideoId(o.videoId)) return null;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  const thumb = str(o.thumbnailUrl);
  return {
    videoId: o.videoId,
    title: str(o.title),
    author: str(o.author),
    // 只接受 https 缩略图地址，其他一律换成默认缩略图
    thumbnailUrl: /^https:\/\//i.test(thumb) ? thumb : `https://i.ytimg.com/vi/${o.videoId}/hqdefault.jpg`,
  };
}

export function serializeQueue(s: QueueState): string {
  const data: StoredQueue = { current: s.current ? toSong(s.current) : null, upcoming: s.upcoming.map(toSong) };
  return JSON.stringify(data);
}

export function deserializeQueue(raw: string | null | undefined): QueueState {
  if (!raw) return EMPTY_QUEUE;
  try {
    const v = JSON.parse(raw) as Partial<StoredQueue>;
    const current = parseSong(v?.current);
    const upcoming = Array.isArray(v?.upcoming)
      ? v.upcoming.map(parseSong).filter((x): x is QueueSong => x !== null)
      : [];
    return { current: current ? makeItem(current) : null, upcoming: upcoming.map(makeItem), finished: false };
  } catch {
    return EMPTY_QUEUE;
  }
}

export function loadQueue(storage: StorageLike | null = defaultStorage()): QueueState {
  if (!storage) return EMPTY_QUEUE;
  try {
    return deserializeQueue(storage.getItem(QUEUE_STORAGE_KEY));
  } catch {
    return EMPTY_QUEUE;
  }
}

export function saveQueue(s: QueueState, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(QUEUE_STORAGE_KEY, serializeQueue(s));
  } catch {
    // 隐私模式或配额满时忽略
  }
}
