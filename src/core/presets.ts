/**
 * 人声效果预设。所有可调数值都集中在这个文件里，试唱后想微调直接改这里。
 *
 * 数值来源：调研报告 §0.2（KTV 前级说明书示例值、开源实现取值归纳出的起点，不是某家 KTV 的出厂值）。
 * 单位：频率 Hz，增益 dB，时间秒（回声延时、混响预延时也是秒）。
 *
 * 2026-12 试唱后：四个预设的回声/混响送量统一放大到原来的 2 倍（= 旧版“音效”拉满的效果，
 * Eason 戴耳机觉得这样最有 KTV 味）。统一按同一倍数放大，预设之间的差别不变，旧设置也能精确换算
 * （见 settings.ts 的 SETTINGS_VERSION 迁移）。离线测量见 docs/preset-measurements.md。
 */

export type PresetId = 'ktv' | 'concert' | 'studio' | 'natural';

export interface PeakingBand {
  freq: number;
  gain: number; // dB，0 = 不处理
  q: number; // peaking 的 Q 是线性值
}

export interface VocalPreset {
  id: PresetId;
  /** 界面显示名 */
  name: string;
  /** 设置抽屉里的一句话说明（不写参数数值） */
  hint: string;
  eq: {
    highpass: number;
    lowMid: PeakingBand;
    presence: PeakingBand;
    highShelf: { freq: number; gain: number };
  };
  compressor: { threshold: number; ratio: number; knee: number; attack: number; release: number };
  /** 回声。send = 0 表示关闭 */
  echo: {
    /** 左声道延时（ping-pong 时是每一跳的间隔） */
    delayL: number;
    /** 右声道延时（ping-pong 时忽略，左右都用 delayL） */
    delayR: number;
    pingPong: boolean;
    feedback: number;
    /** 回路里的高切（lowpass）和低切（highpass） */
    lowpass: number;
    highpass: number;
    send: number;
  };
  reverb: {
    /** 衰减时间（约等于 RT60） */
    decay: number;
    preDelay: number;
    /** 混响返回高通 */
    returnHighpass: number;
    send: number;
  };
  dry: number;
}

/** lowpass/highpass 的 Q 单位是 dB；-3.01 dB ≈ 线性 0.707，截止频率处没有峰，放进反馈环不会自激 */
export const FILTER_Q_NO_PEAK = -3.01;
/** 回声反馈系数上限 */
export const MAX_FEEDBACK = 0.7;

export const PRESETS: Record<PresetId, VocalPreset> = {
  ktv: {
    id: 'ktv',
    name: 'KTV 包厢',
    hint: '回声加混响',
    eq: {
      highpass: 100,
      lowMid: { freq: 300, gain: -3, q: 1 },
      presence: { freq: 4000, gain: 3, q: 0.8 },
      highShelf: { freq: 10000, gain: 2 },
    },
    compressor: { threshold: -24, ratio: 3, knee: 6, attack: 0.005, release: 0.15 },
    echo: { delayL: 0.18, delayR: 0.2, pingPong: false, feedback: 0.3, lowpass: 4000, highpass: 250, send: 0.5 },
    reverb: { decay: 1.8, preDelay: 0.025, returnHighpass: 200, send: 0.4 },
    dry: 1.0,
  },
  concert: {
    id: 'concert',
    name: '演唱会',
    hint: '长回声，大厅混响',
    eq: {
      highpass: 100,
      lowMid: { freq: 300, gain: -2, q: 1 },
      presence: { freq: 4000, gain: 2, q: 0.8 },
      highShelf: { freq: 10000, gain: 2 },
    },
    compressor: { threshold: -24, ratio: 3, knee: 6, attack: 0.005, release: 0.15 },
    echo: { delayL: 0.28, delayR: 0.28, pingPong: true, feedback: 0.35, lowpass: 3500, highpass: 250, send: 0.4 },
    reverb: { decay: 3.0, preDelay: 0.04, returnHighpass: 200, send: 0.6 },
    dry: 0.9,
  },
  studio: {
    id: 'studio',
    name: '录音棚',
    hint: '不加回声，短混响',
    eq: {
      highpass: 90,
      lowMid: { freq: 300, gain: -3, q: 1 },
      presence: { freq: 4000, gain: 2, q: 0.8 },
      highShelf: { freq: 10000, gain: 1 },
    },
    compressor: { threshold: -22, ratio: 3, knee: 6, attack: 0.005, release: 0.12 },
    echo: { delayL: 0.18, delayR: 0.2, pingPong: false, feedback: 0, lowpass: 4000, highpass: 250, send: 0 },
    reverb: { decay: 0.9, preDelay: 0.02, returnHighpass: 200, send: 0.2 },
    dry: 1.0,
  },
  natural: {
    id: 'natural',
    name: '原声',
    hint: '很轻的房间感',
    eq: {
      highpass: 100,
      lowMid: { freq: 300, gain: 0, q: 1 },
      presence: { freq: 4000, gain: 0, q: 0.8 },
      highShelf: { freq: 10000, gain: 0 },
    },
    compressor: { threshold: -20, ratio: 2, knee: 6, attack: 0.01, release: 0.15 },
    echo: { delayL: 0.18, delayR: 0.2, pingPong: false, feedback: 0, lowpass: 4000, highpass: 250, send: 0 },
    reverb: { decay: 0.5, preDelay: 0.01, returnHighpass: 200, send: 0.12 },
    dry: 1.0,
  },
};

export const PRESET_ORDER: PresetId[] = ['ktv', 'concert', 'studio', 'natural'];
export const DEFAULT_PRESET: PresetId = 'ktv';

/** 2026-12 送量统一放大的倍数（旧设置迁移时用：新“音效”= 旧“音效” / SEND_RESCALE） */
export const SEND_RESCALE = 2;

/**
 * “音效”滑块（0..1）→ 回声送量、混响送量的倍数。
 * 默认 0.5 = 预设原值；0 = 全关；1 = 预设的两倍。
 */
export const DEFAULT_EFFECT = 0.5;
export const MAX_EFFECT_SCALE = 2;

export function isPresetId(v: unknown): v is PresetId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, v);
}

export function getPreset(id: unknown): VocalPreset {
  return PRESETS[isPresetId(id) ? id : DEFAULT_PRESET];
}

export function effectScale(effect: number): number {
  const e = Number.isFinite(effect) ? Math.min(1, Math.max(0, effect)) : DEFAULT_EFFECT;
  return e * MAX_EFFECT_SCALE;
}

/** 反馈系数夹到 [0, MAX_FEEDBACK]，避免自激 */
export function clampFeedback(fb: number): number {
  return Number.isFinite(fb) ? Math.min(MAX_FEEDBACK, Math.max(0, fb)) : 0;
}

/** 按“音效”量算出实际送量 */
export function sendLevels(preset: VocalPreset, effect: number): { echo: number; reverb: number } {
  const k = effectScale(effect);
  return { echo: preset.echo.send * k, reverb: preset.reverb.send * k };
}
