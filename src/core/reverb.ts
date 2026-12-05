/** 代码生成的混响脉冲响应（无外部音频文件）。 */

export interface ImpulseOptions {
  /** 混响时长（秒） */
  duration?: number;
  /** 衰减指数，越大衰减越快 */
  decay?: number;
  /** 预延迟（秒） */
  preDelay?: number;
  /** 伪随机种子，保证可复现 */
  seed?: number;
}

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

/** 生成立体声脉冲响应的原始采样数据（左右声道使用不同噪声，形成空间感）。 */
export function generateImpulseChannels(sampleRate: number, opts: ImpulseOptions = {}): [Float32Array, Float32Array] {
  const duration = opts.duration ?? 2.2;
  const decay = opts.decay ?? 3;
  const preDelay = opts.preDelay ?? 0.012;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const delaySamples = Math.floor(sampleRate * preDelay);
  const rand = seededRandom(opts.seed ?? 20240611);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let i = delaySamples; i < length; i++) {
    const t = (i - delaySamples) / (length - delaySamples);
    const env = Math.pow(1 - t, decay);
    left[i] = (rand() * 2 - 1) * env;
    right[i] = (rand() * 2 - 1) * env;
  }
  return [left, right];
}

export function createImpulseBuffer(ctx: BaseAudioContext, opts?: ImpulseOptions): AudioBuffer {
  const [l, r] = generateImpulseChannels(ctx.sampleRate, opts);
  const buffer = ctx.createBuffer(2, l.length, ctx.sampleRate);
  buffer.getChannelData(0).set(l);
  buffer.getChannelData(1).set(r);
  return buffer;
}
