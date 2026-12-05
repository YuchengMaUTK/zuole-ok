/** 本地设置（localStorage）。只存在本机，不上传。 */

export interface MixerSettings {
  deviceId: string;
  micVolume: number; // 0..1
  reverb: number; // 0..1
  /** YouTube 伴奏音量（IFrame Player setVolume，0..100） */
  accompanimentVolume: number;
  headphoneTipShown: boolean;
}

export const DEFAULT_SETTINGS: MixerSettings = {
  deviceId: '',
  micVolume: 0.35, // 默认监听音量偏低，降低啸叫风险
  reverb: 0.3,
  accompanimentVolume: 80,
  headphoneTipShown: false,
};

const KEY = 'ktv.mixer.v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const clamp01 = (n: unknown, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;

export function loadSettings(storage: StorageLike | null = defaultStorage()): MixerSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const v = JSON.parse(raw) as Partial<MixerSettings>;
    return {
      deviceId: typeof v.deviceId === 'string' ? v.deviceId : DEFAULT_SETTINGS.deviceId,
      micVolume: clamp01(v.micVolume, DEFAULT_SETTINGS.micVolume),
      reverb: clamp01(v.reverb, DEFAULT_SETTINGS.reverb),
      accompanimentVolume:
        typeof v.accompanimentVolume === 'number' && Number.isFinite(v.accompanimentVolume)
          ? Math.round(Math.min(100, Math.max(0, v.accompanimentVolume)))
          : DEFAULT_SETTINGS.accompanimentVolume,
      headphoneTipShown: v.headphoneTipShown === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: MixerSettings, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 隐私模式或配额满时忽略
  }
}
