/**
 * 正在唱的这首的播放进度（localStorage），用于刷新页面后从上次的位置接着唱。
 * 只存 videoId 和秒数，不上传。
 */

export const PROGRESS_KEY = 'ktv.progress.v1';
/** 播放时每隔几秒存一次 */
export const PROGRESS_SAVE_MS = 3000;
/** 小于这个秒数就当作从头唱，不值得接着 */
export const MIN_RESUME_SECONDS = 3;
/** 接着唱时往回退一点，免得开头一句被吞掉 */
export const RESUME_REWIND_SECONDS = 2;

export interface Progress {
  videoId: string;
  seconds: number;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadProgress(storage: StorageLike | null = defaultStorage()): Progress | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Progress>;
    if (typeof v?.videoId !== 'string' || typeof v.seconds !== 'number' || !Number.isFinite(v.seconds) || v.seconds < 0) return null;
    return { videoId: v.videoId, seconds: v.seconds };
  } catch {
    return null;
  }
}

export function saveProgress(p: Progress, storage: StorageLike | null = defaultStorage()): void {
  if (!storage || !p.videoId || !Number.isFinite(p.seconds)) return;
  try {
    storage.setItem(PROGRESS_KEY, JSON.stringify({ videoId: p.videoId, seconds: Math.max(0, Math.floor(p.seconds)) }));
  } catch {
    // 隐私模式或配额满时忽略
  }
}

export function clearProgress(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(PROGRESS_KEY);
  } catch {
    // 忽略
  }
}

/**
 * 播放器第一次创建时从第几秒开始：
 * - 链接里带了 t=（item.start）就听链接的；
 * - 否则如果存的进度是同一首，就从那里（往回退两秒）接着唱；
 * - 其他情况从头。
 */
export function resumeStart(item: { videoId: string; start?: number }, saved: Progress | null): number {
  if (item.start && item.start > 0) return item.start;
  if (!saved || saved.videoId !== item.videoId || saved.seconds < MIN_RESUME_SECONDS) return 0;
  return Math.max(0, Math.floor(saved.seconds - RESUME_REWIND_SECONDS));
}
