/** 本地设置（localStorage）。只存在本机，不上传。 */
import { DEFAULT_EFFECT, DEFAULT_PRESET, SEND_RESCALE, isPresetId, type PresetId } from './presets';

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
  // 新用户默认值（2026-12 试唱后）：人声 0.5 = 增益 2（旧版拉满），音效 0.5 = 旧版音效拉满，伴奏 80。
  // 已存的旧设置不会被这里覆盖，而是按 SETTINGS_VERSION 换算到新刻度（听起来不变）。
  micVolume: 0.5,
  effect: DEFAULT_EFFECT,
  preset: DEFAULT_PRESET,
  accompanimentVolume: 80,
  headphoneTipShown: false,
};

const KEY = 'ktv.mixer.v1';

/**
 * 存储格式版本。
 * - 没有 version（旧版）：人声滑块 0..1 → 增益 0..2；音效 0.5 = 旧送量。
 * - 2：人声滑块 0..1 → 增益 0..4（MAX_MIC_GAIN）；送量整体放大 SEND_RESCALE 倍。
 *   旧设置迁移时滑块位置减半，实际增益和实际送量不变。
 */
export const SETTINGS_VERSION = 2;
/** 旧版人声增益上限，迁移换算用 */
const V1_MAX_MIC_GAIN = 2;
const V2_MAX_MIC_GAIN = 4;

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
    const v = JSON.parse(raw) as Partial<MixerSettings> & { version?: unknown };
    const legacy = v.version !== SETTINGS_VERSION;
    const mic = clamp01(v.micVolume, NaN);
    const effect = clamp01(v.effect, NaN);
    return {
      deviceId: typeof v.deviceId === 'string' ? v.deviceId : DEFAULT_SETTINGS.deviceId,
      micVolume: Number.isNaN(mic) ? DEFAULT_SETTINGS.micVolume : legacy ? (mic * V1_MAX_MIC_GAIN) / V2_MAX_MIC_GAIN : mic,
      effect: Number.isNaN(effect) ? DEFAULT_SETTINGS.effect : legacy ? effect / SEND_RESCALE : effect,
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
    storage.setItem(KEY, JSON.stringify({ ...s, version: SETTINGS_VERSION }));
  } catch {
    // 隐私模式或配额满时忽略
  }
}
