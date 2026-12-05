/** 本地设置（localStorage）。只存在本机，不上传。 */
import { DEFAULT_EFFECT, DEFAULT_PRESET, isPresetId, type PresetId } from './presets';

export interface MixerSettings {
  deviceId: string;
  micVolume: number; // 0..1
  /** “音效”整体效果量 0..1（0.5 = 预设原值） */
  effect: number;
  /** 人声效果预设 */
  preset: PresetId;
  /** YouTube 伴奏音量（IFrame Player setVolume，0..100） */
  accompanimentVolume: number;
  headphoneTipShown: boolean;
}

export const DEFAULT_SETTINGS: MixerSettings = {
  deviceId: '',
  // 新用户默认值：人声比以前大、伴奏比以前小（YouTube 伴奏多半做过响度最大化，人声容易被压住）。
  // 已存在 localStorage 里的设置照旧读取，不会被这里覆盖。
  micVolume: 0.55,
  effect: DEFAULT_EFFECT,
  preset: DEFAULT_PRESET,
  accompanimentVolume: 65,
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
      effect: clamp01(v.effect, DEFAULT_SETTINGS.effect),
      preset: isPresetId(v.preset) ? v.preset : DEFAULT_SETTINGS.preset,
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
