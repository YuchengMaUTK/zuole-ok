/**
 * 本地麦克风混音链路（与 UI 无关）。
 *
 *   麦克风 → 输入增益 → 压缩 → 限幅 ─┬─→ 干声增益 ──────────────┬─→ 输出
 *                                     └─→ 混响(Convolver) → 湿声增益 ┘
 *
 * 只处理本地麦克风声音，不接触 YouTube 播放器的音频。
 */
import { createImpulseBuffer } from './reverb';
import { estimateLatencyMs } from './devices';

export interface MixerDeps {
  createContext: () => AudioContext;
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>;
}

export interface MixerOptions {
  micVolume: number; // 0..1
  reverb: number; // 0..1
}

/** 增益映射：滑块 0..1 → 实际增益 0..MAX_MIC_GAIN */
export const MAX_MIC_GAIN = 2;
export const MAX_WET_GAIN = 0.9;

export const COMPRESSOR_PARAMS = { threshold: -24, knee: 12, ratio: 4, attack: 0.003, release: 0.25 } as const;
export const LIMITER_PARAMS = { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.1 } as const;

export function buildAudioConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  };
}

function setParams(node: DynamicsCompressorNode, p: Record<keyof typeof COMPRESSOR_PARAMS, number>) {
  node.threshold.value = p.threshold;
  node.knee.value = p.knee;
  node.ratio.value = p.ratio;
  node.attack.value = p.attack;
  node.release.value = p.release;
}

interface Chain {
  ctx: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  input: GainNode;
  compressor: DynamicsCompressorNode;
  limiter: DynamicsCompressorNode;
  dry: GainNode;
  convolver: ConvolverNode;
  wet: GainNode;
}

export class MicMixer {
  private chain: Chain | null = null;
  private opts: MixerOptions;
  /** 防止并发 start/stop 交错 */
  private op: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly deps: MixerDeps,
    opts: MixerOptions,
  ) {
    this.opts = { ...opts };
  }

  get running(): boolean {
    return this.chain !== null;
  }

  /** 当前实际使用的设备 ID / 名称（来自 track settings / label） */
  get activeTrack(): MediaStreamTrack | null {
    return this.chain?.stream.getAudioTracks()[0] ?? null;
  }

  get context(): AudioContext | null {
    return this.chain?.ctx ?? null;
  }

  latencyMs(): number | null {
    return this.chain ? estimateLatencyMs(this.chain.ctx) : null;
  }

  /** 打开麦克风；若已打开则先拆除旧链路（用于切换设备）。 */
  start(deviceId?: string): Promise<void> {
    return this.enqueue(async () => {
      await this.teardown();
      const stream = await this.deps.mediaDevices.getUserMedia(buildAudioConstraints(deviceId));
      let ctx: AudioContext | null = null;
      try {
        ctx = this.deps.createContext();
        if (ctx.state === 'suspended') await ctx.resume();
        this.chain = this.build(ctx, stream);
      } catch (err) {
        stream.getTracks().forEach((t) => t.stop());
        if (ctx) await ctx.close().catch(() => undefined);
        throw err;
      }
    });
  }

  /** 关麦：断开所有节点、停止 track、关闭 AudioContext。 */
  stop(): Promise<void> {
    return this.enqueue(() => this.teardown());
  }

  setMicVolume(v: number): void {
    this.opts.micVolume = clamp01(v);
    if (this.chain) ramp(this.chain.ctx, this.chain.input.gain, this.opts.micVolume * MAX_MIC_GAIN);
  }

  setReverb(v: number): void {
    this.opts.reverb = clamp01(v);
    if (this.chain) {
      ramp(this.chain.ctx, this.chain.wet.gain, this.opts.reverb * MAX_WET_GAIN);
      ramp(this.chain.ctx, this.chain.dry.gain, dryGainFor(this.opts.reverb));
    }
  }

  private build(ctx: AudioContext, stream: MediaStream): Chain {
    const source = ctx.createMediaStreamSource(stream);
    const input = ctx.createGain();
    input.gain.value = this.opts.micVolume * MAX_MIC_GAIN;

    const compressor = ctx.createDynamicsCompressor();
    setParams(compressor, COMPRESSOR_PARAMS);
    const limiter = ctx.createDynamicsCompressor();
    setParams(limiter, LIMITER_PARAMS);

    const dry = ctx.createGain();
    dry.gain.value = dryGainFor(this.opts.reverb);

    const convolver = ctx.createConvolver();
    convolver.normalize = true;
    convolver.buffer = createImpulseBuffer(ctx);
    const wet = ctx.createGain();
    wet.gain.value = this.opts.reverb * MAX_WET_GAIN;

    source.connect(input);
    input.connect(compressor);
    compressor.connect(limiter);
    limiter.connect(dry);
    limiter.connect(convolver);
    convolver.connect(wet);
    dry.connect(ctx.destination);
    wet.connect(ctx.destination);

    return { ctx, stream, source, input, compressor, limiter, dry, convolver, wet };
  }

  private async teardown(): Promise<void> {
    const c = this.chain;
    if (!c) return;
    this.chain = null;
    for (const node of [c.source, c.input, c.compressor, c.limiter, c.dry, c.convolver, c.wet]) {
      try {
        node.disconnect();
      } catch {
        // 已断开
      }
    }
    c.stream.getTracks().forEach((t) => t.stop());
    if (c.ctx.state !== 'closed') await c.ctx.close().catch(() => undefined);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.op.then(fn, fn);
    this.op = next.catch(() => undefined);
    return next;
  }
}

/** 混响越大，干声略降，避免总音量叠加过响 */
export function dryGainFor(reverb: number): number {
  return 1 - clamp01(reverb) * 0.3;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function ramp(ctx: AudioContext, param: AudioParam, value: number) {
  const now = ctx.currentTime;
  if (typeof param.setTargetAtTime === 'function') {
    param.cancelScheduledValues?.(now);
    param.setTargetAtTime(value, now, 0.02);
  } else {
    param.value = value;
  }
}

export function createBrowserMixer(opts: MixerOptions): MicMixer {
  return new MicMixer(
    {
      createContext: () => new AudioContext({ latencyHint: 'interactive' }),
      mediaDevices: navigator.mediaDevices,
    },
    opts,
  );
}
