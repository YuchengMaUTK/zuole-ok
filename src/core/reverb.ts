/**
 * 代码生成的混响脉冲响应（不打包任何外部 IR 文件）。
 *
 * - 尾音：左右独立的噪声，按衰减时间（约 RT60）做指数包络；
 * - 高频比低频衰减得快：噪声经过一个截止频率随时间下降的一阶低通（思路同 reverbGen，自己实现）；
 * - 开头：预延时之后放几个稀疏的早期反射，左右位置不同；尾音有短淡入。
 */

export interface ImpulseOptions {
  /** 衰减时间（秒，到 -60 dB） */
  decay?: number;
  /** 预延时（秒） */
  preDelay?: number;
  /** 伪随机种子，保证可复现 */
  seed?: number;
}

/** 尾音开头的截止频率和衰减结束时的截止频率 */
const CUTOFF_START = 12000;
const CUTOFF_END = 1500;
/** 尾音淡入 */
const FADE_IN = 0.008;
/** 早期反射：个数和出现的时间窗（预延时之后） */
const EARLY_COUNT = 6;
const EARLY_FROM = 0.004;
const EARLY_TO = 0.07;

/** 简单的确定性伪随机数（mulberry32） */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function channel(sampleRate: number, decay: number, preDelay: number, rand: () => number): Float32Array {
  const pre = Math.floor(sampleRate * preDelay);
  const tail = Math.max(1, Math.floor(sampleRate * decay));
  const out = new Float32Array(pre + tail);
  const fade = Math.max(1, Math.floor(sampleRate * FADE_IN));
  const k = Math.log(1000) / decay; // 幅度在 decay 秒衰减 60 dB
  const ratio = CUTOFF_END / CUTOFF_START;
  let lp = 0;
  for (let i = 0; i < tail; i++) {
    const t = i / sampleRate;
    const fc = CUTOFF_START * Math.pow(ratio, Math.min(1, t / decay));
    const a = 1 - Math.exp((-2 * Math.PI * fc) / sampleRate);
    lp += a * (rand() * 2 - 1 - lp);
    // 低通会压低幅度，除以 sqrt(a) 粗略补回宽带能量，只让高频变暗
    const env = Math.exp(-k * t) * Math.min(1, i / fade);
    out[pre + i] = (lp / Math.sqrt(Math.max(a, 1e-3))) * env * 0.35;
  }
  for (let n = 0; n < EARLY_COUNT; n++) {
    const t = EARLY_FROM + rand() * (EARLY_TO - EARLY_FROM);
    const idx = pre + Math.floor(t * sampleRate);
    if (idx >= out.length) continue;
    const amp = 0.6 * Math.exp(-k * t) * (0.6 + 0.4 * rand());
    out[idx] += rand() < 0.5 ? -amp : amp;
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 1) for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}

/** 生成立体声脉冲响应的原始采样数据（左右声道用不同噪声和不同早期反射，形成空间感）。 */
export function generateImpulseChannels(sampleRate: number, opts: ImpulseOptions = {}): [Float32Array, Float32Array] {
  const decay = Math.max(0.05, opts.decay ?? 1.8);
  const preDelay = Math.max(0, opts.preDelay ?? 0.025);
  const rand = seededRandom(opts.seed ?? 20240611);
  return [channel(sampleRate, decay, preDelay, rand), channel(sampleRate, decay, preDelay, rand)];
}

export function createImpulseBuffer(ctx: BaseAudioContext, opts?: ImpulseOptions): AudioBuffer {
  const [l, r] = generateImpulseChannels(ctx.sampleRate, opts);
  const buffer = ctx.createBuffer(2, l.length, ctx.sampleRate);
  buffer.getChannelData(0).set(l);
  buffer.getChannelData(1).set(r);
  return buffer;
}
