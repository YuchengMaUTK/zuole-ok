/**
 * 本地麦克风混音链路（与 UI 无关）。
 *
 *   麦克风 → 输入增益 → EQ（高通 → 300 Hz → 4 kHz → 10 kHz 高架）→ 压缩器（只一个）
 *     ┬─→ 干声 ─────────────────────────────────────────────┐
 *     ├─→ 回声送 → 左/右 Delay（反馈环里带高通 + 低通）→ 回声返回 ─┼─→ WaveShaper 软限幅 → 输出
 *     └─→ 混响送 → Convolver（代码生成 IR）→ 高通 → 混响返回 ───┘
 *
 * 只处理本地麦克风声音，不接触 YouTube 播放器的音频。预设数值全在 ./presets.ts。
 */
import { createImpulseBuffer } from './reverb';
import { estimateLatencyMs } from './devices';
import {
  DEFAULT_EFFECT,
  FILTER_Q_NO_PEAK,
  clampFeedback,
  getPreset,
  sendLevels,
  type PresetId,
  type VocalPreset,
} from './presets';

export interface MixerDeps {
  createContext: () => AudioContext;
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>;
  /** 切预设时的等待（测试里可替换） */
  wait?: (ms: number) => Promise<void>;
}

export interface MixerOptions {
  micVolume: number; // 0..1
  /** “音效”整体效果量 0..1，按比例同时调回声送量和混响送量 */
  effect?: number;
  preset?: PresetId;
}

/**
 * 增益映射：滑块 0..1 → 实际增益 0..MAX_MIC_GAIN（线性）。
 * 2026-12 从 2 提到 4：旧版拉满（增益 2）现在在滑块中间，还能再往上推 6 dB。
 */
export const MAX_MIC_GAIN = 4;
/** DelayNode 最大延时（秒） */
export const MAX_DELAY = 1;
/** 普通参数平滑（setTargetAtTime 的时间常数，秒） */
export const PARAM_TAU = 0.02;
/** 改 delayTime 的时间常数（秒），避免“磁带变速”式的变调 */
export const DELAY_TAU = 0.05;
/** 切预设：回声/混响先渐变到 0（等这么久让回声回路排空），改完参数再等一会儿，然后渐变回来 */
export const SWITCH_FADE_OUT_MS = 380;
export const SWITCH_SETTLE_MS = 250;
/** 软限幅：|x| 低于这个值完全线性，以上用 tanh 圆滑地压向 1 */
export const SOFT_CLIP_KNEE = 0.6;
/** Chrome 的 DynamicsCompressorNode 固定 6 ms look-ahead */
export const COMPRESSOR_LOOKAHEAD_MS = 6;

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

/** tanh 软限幅曲线：小信号增益 1，接近满幅时圆滑地压住，不硬削波 */
export function softClipCurve(size = 2049, knee = SOFT_CLIP_KNEE): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(size * 4));
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    const ax = Math.abs(x);
    const y = ax <= knee ? ax : knee + (1 - knee) * Math.tanh((ax - knee) / (1 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** 从输入增益到软限幅的整条人声链路（不含麦克风源和输出），app 和离线测量共用 */
export interface VocalChain {
  ctx: BaseAudioContext;
  input: GainNode;
  highpass: BiquadFilterNode;
  lowMid: BiquadFilterNode;
  presence: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  dry: GainNode;
  echoSend: GainNode;
  echoInL: GainNode;
  echoInR: GainNode;
  delayL: DelayNode;
  delayR: DelayNode;
  loopHpL: BiquadFilterNode;
  loopLpL: BiquadFilterNode;
  loopHpR: BiquadFilterNode;
  loopLpR: BiquadFilterNode;
  fbLL: GainNode;
  fbLR: GainNode;
  fbRL: GainNode;
  fbRR: GainNode;
  merger: ChannelMergerNode;
  echoOut: GainNode;
  reverbSend: GainNode;
  convolver: ConvolverNode;
  reverbHp: BiquadFilterNode;
  reverbOut: GainNode;
  /** 链路出口（软限幅） */
  limiter: WaveShaperNode;
}

interface Chain extends VocalChain {
  ctx: AudioContext;
  stream: MediaStream;
  preset: PresetId;
  switching: boolean;
  source: MediaStreamAudioSourceNode;
}

/** 回声回路的路由：KTV 包厢左右各自反馈（错开延时），演唱会左右交叉反馈（ping-pong） */
export function echoRouting(p: VocalPreset): { inL: number; inR: number; ll: number; rr: number; lr: number; rl: number } {
  const fb = clampFeedback(p.echo.feedback);
  return p.echo.pingPong
    ? { inL: 1, inR: 0, ll: 0, rr: 0, lr: fb, rl: fb }
    : { inL: 1, inR: 1, ll: fb, rr: fb, lr: 0, rl: 0 };
}

export class MicMixer {
  private chain: Chain | null = null;
  private opts: Required<MixerOptions>;
  /** 防止并发 start/stop 交错 */
  private op: Promise<unknown> = Promise.resolve();
  /** 切预设的序号：新的一次切换会让旧的放弃 */
  private switchSeq = 0;

  constructor(
    private readonly deps: MixerDeps,
    opts: MixerOptions,
  ) {
    this.opts = {
      micVolume: clamp01(opts.micVolume),
      effect: opts.effect === undefined ? DEFAULT_EFFECT : clamp01(opts.effect),
      preset: getPreset(opts.preset).id,
    };
  }

  get running(): boolean {
    return this.chain !== null;
  }

  /** 当前实际使用的设备 track */
  get activeTrack(): MediaStreamTrack | null {
    return this.chain?.stream.getAudioTracks()[0] ?? null;
  }

  get context(): AudioContext | null {
    return this.chain?.ctx ?? null;
  }

  get preset(): PresetId {
    return this.opts.preset;
  }

  /** 实际生效的预设（切换中途可能还是旧的） */
  get activePreset(): PresetId | null {
    return this.chain?.preset ?? null;
  }

  /** 输出侧延迟（baseLatency + outputLatency）加上压缩器 look-ahead，不含麦克风输入延迟 */
  latencyMs(): number | null {
    if (!this.chain) return null;
    const out = estimateLatencyMs(this.chain.ctx);
    return out === null ? null : out + COMPRESSOR_LOOKAHEAD_MS;
  }

  /** 麦克风输入延迟（毫秒），浏览器给不出时返回 null */
  inputLatencyMs(): number | null {
    const track = this.activeTrack as (MediaStreamTrack & { stats?: { latency?: number } }) | null;
    if (!track) return null;
    const statLatency = track.stats?.latency; // Chrome 125+，毫秒
    if (typeof statLatency === 'number' && Number.isFinite(statLatency) && statLatency > 0) return Math.round(statLatency);
    const s = track.getSettings?.() as { latency?: number } | undefined; // 秒
    if (typeof s?.latency === 'number' && Number.isFinite(s.latency) && s.latency > 0) return Math.round(s.latency * 1000);
    return null;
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
    if (this.chain) target(this.chain.ctx, this.chain.input.gain, this.opts.micVolume * MAX_MIC_GAIN);
  }

  /** “音效”整体效果量：按比例同时调回声送量和混响送量 */
  setEffect(v: number): void {
    this.opts.effect = clamp01(v);
    const c = this.chain;
    if (!c || c.switching) return; // 切换中：渐变回来时会用新值
    const s = sendLevels(getPreset(c.preset), this.opts.effect);
    target(c.ctx, c.echoSend.gain, s.echo);
    target(c.ctx, c.reverbSend.gain, s.reverb);
  }

  /**
   * 切预设：回声/混响先渐变到 0 并排空回声回路，改参数（delayTime 用 setTargetAtTime），
   * 等参数稳定后再渐变回来。干声一直在，不会断声、爆音或变调。
   */
  async setPreset(id: PresetId): Promise<void> {
    this.opts.preset = getPreset(id).id;
    const c = this.chain;
    if (!c) return;
    const seq = ++this.switchSeq;
    if (c.preset === this.opts.preset && !c.switching) return;
    const wait = this.deps.wait ?? defaultWait;
    const { ctx } = c;
    c.switching = true;
    for (const g of [c.echoOut, c.reverbOut, c.echoSend, c.reverbSend, c.fbLL, c.fbLR, c.fbRL, c.fbRR]) target(ctx, g.gain, 0);
    await wait(SWITCH_FADE_OUT_MS);
    if (this.chain !== c || seq !== this.switchSeq) return;

    const p = getPreset(this.opts.preset);
    this.applyStatic(c, p, true);
    c.preset = p.id;
    await wait(SWITCH_SETTLE_MS);
    if (this.chain !== c || seq !== this.switchSeq) return;

    this.applyLevels(c, p, true);
    c.switching = false;
  }

  private build(ctx: AudioContext, stream: MediaStream): Chain {
    const vc = buildVocalChain(ctx, this.opts);
    const source = ctx.createMediaStreamSource(stream);
    source.connect(vc.input);
    vc.limiter.connect(ctx.destination);
    return { ...vc, ctx, stream, source, preset: this.opts.preset, switching: false };
  }

  private applyStatic(c: Chain, p: VocalPreset, smooth: boolean) {
    applyPresetStatic(c, p, smooth);
  }

  private applyLevels(c: Chain, p: VocalPreset, smooth: boolean) {
    applyPresetLevels(c, p, this.opts.effect, smooth);
  }

  private async teardown(): Promise<void> {
    const c = this.chain;
    if (!c) return;
    this.chain = null;
    for (const v of Object.values(c)) {
      if (v && typeof v === 'object' && 'disconnect' in v && v !== c.ctx && typeof v.disconnect === 'function') {
        try {
          (v as AudioNode).disconnect();
        } catch {
          // 已断开
        }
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

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

const defaultWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 平滑地把参数移到目标值（先 hold 住当前值，避免 cancel 后跳变） */
function target(ctx: BaseAudioContext, param: AudioParam, value: number, tau = PARAM_TAU) {
  const now = ctx.currentTime;
  if (typeof param.setTargetAtTime !== 'function') {
    param.value = value;
    return;
  }
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues?.(now);
  param.setTargetAtTime(value, now, tau);
}

/** latencyHint 0：比 'interactive' 少约 5–6 ms 输出缓冲。Chromium 156 实测开麦切预设没有 underrun（见 README）；慢机器上有爆音就改回 'interactive' */
export const LATENCY_HINT: AudioContextLatencyCategory | number = 0;

export function createBrowserMixer(opts: MixerOptions): MicMixer {
  return new MicMixer(
    {
      createContext: () => new AudioContext({ latencyHint: LATENCY_HINT }),
      mediaDevices: navigator.mediaDevices,
    },
    opts,
  );
}

/**
 * 建一条完整人声链路（输入增益 → EQ → 压缩 → 干声/回声/混响 → 软限幅），按预设和“音效”量设好参数。
 * 不连麦克风也不连输出：MicMixer 接麦克风和 destination；离线测量（docs/measure）接测试信号和 OfflineAudioContext。
 */
export function buildVocalChain(ctx: BaseAudioContext, opts: Required<MixerOptions>): VocalChain {
  const biquad = (type: BiquadFilterType) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    return f;
  };
  const gain = (v = 1) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const limiter = ctx.createWaveShaper();
  limiter.curve = softClipCurve();
  limiter.oversample = 'none'; // 开过采样会带来额外延迟

  const c: VocalChain = {
    ctx,
    input: gain(clamp01(opts.micVolume) * MAX_MIC_GAIN),
    highpass: biquad('highpass'),
    lowMid: biquad('peaking'),
    presence: biquad('peaking'),
    highShelf: biquad('highshelf'),
    compressor: ctx.createDynamicsCompressor(),
    dry: gain(),
    echoSend: gain(0),
    echoInL: gain(),
    echoInR: gain(),
    delayL: ctx.createDelay(MAX_DELAY),
    delayR: ctx.createDelay(MAX_DELAY),
    loopHpL: biquad('highpass'),
    loopLpL: biquad('lowpass'),
    loopHpR: biquad('highpass'),
    loopLpR: biquad('lowpass'),
    fbLL: gain(0),
    fbLR: gain(0),
    fbRL: gain(0),
    fbRR: gain(0),
    merger: ctx.createChannelMerger(2),
    echoOut: gain(1),
    reverbSend: gain(0),
    convolver: ctx.createConvolver(),
    reverbHp: biquad('highpass'),
    reverbOut: gain(1),
    limiter,
  };
  for (const f of [c.highpass, c.loopHpL, c.loopLpL, c.loopHpR, c.loopLpR, c.reverbHp]) f.Q.value = FILTER_Q_NO_PEAK;
  c.convolver.normalize = true;

  const p = getPreset(opts.preset);
  applyPresetStatic(c, p, false);
  applyPresetLevels(c, p, opts.effect, false);

  // 主干
  c.input.connect(c.highpass);
  c.highpass.connect(c.lowMid);
  c.lowMid.connect(c.presence);
  c.presence.connect(c.highShelf);
  c.highShelf.connect(c.compressor);
  // 干声
  c.compressor.connect(c.dry);
  c.dry.connect(c.limiter);
  // 回声：wet 从 delay 后面取，反馈环里经过高通 + 低通
  c.compressor.connect(c.echoSend);
  c.echoSend.connect(c.echoInL);
  c.echoSend.connect(c.echoInR);
  c.echoInL.connect(c.delayL);
  c.echoInR.connect(c.delayR);
  c.delayL.connect(c.loopHpL);
  c.loopHpL.connect(c.loopLpL);
  c.loopLpL.connect(c.fbLL);
  c.loopLpL.connect(c.fbLR);
  c.delayR.connect(c.loopHpR);
  c.loopHpR.connect(c.loopLpR);
  c.loopLpR.connect(c.fbRR);
  c.loopLpR.connect(c.fbRL);
  c.fbLL.connect(c.delayL);
  c.fbRL.connect(c.delayL);
  c.fbRR.connect(c.delayR);
  c.fbLR.connect(c.delayR);
  c.delayL.connect(c.merger, 0, 0);
  c.delayR.connect(c.merger, 0, 1);
  c.merger.connect(c.echoOut);
  c.echoOut.connect(c.limiter);
  // 混响
  c.compressor.connect(c.reverbSend);
  c.reverbSend.connect(c.convolver);
  c.convolver.connect(c.reverbHp);
  c.reverbHp.connect(c.reverbOut);
  c.reverbOut.connect(c.limiter);
  return c;
}

/** EQ、压缩、回声延时/滤波、混响 IR（smooth = 切换时用 setTargetAtTime） */
export function applyPresetStatic(c: VocalChain, p: VocalPreset, smooth: boolean): void {
  const { ctx } = c;
  const set = (param: AudioParam, v: number, tau = PARAM_TAU) => (smooth ? target(ctx, param, v, tau) : void (param.value = v));
  set(c.highpass.frequency, p.eq.highpass);
  set(c.lowMid.frequency, p.eq.lowMid.freq);
  set(c.lowMid.gain, p.eq.lowMid.gain);
  set(c.lowMid.Q, p.eq.lowMid.q);
  set(c.presence.frequency, p.eq.presence.freq);
  set(c.presence.gain, p.eq.presence.gain);
  set(c.presence.Q, p.eq.presence.q);
  set(c.highShelf.frequency, p.eq.highShelf.freq);
  set(c.highShelf.gain, p.eq.highShelf.gain);
  const comp = p.compressor;
  set(c.compressor.threshold, comp.threshold);
  set(c.compressor.ratio, comp.ratio);
  set(c.compressor.knee, comp.knee);
  set(c.compressor.attack, comp.attack);
  set(c.compressor.release, comp.release);
  const right = p.echo.pingPong ? p.echo.delayL : p.echo.delayR;
  set(c.delayL.delayTime, Math.min(MAX_DELAY, p.echo.delayL), DELAY_TAU);
  set(c.delayR.delayTime, Math.min(MAX_DELAY, right), DELAY_TAU);
  for (const f of [c.loopHpL, c.loopHpR]) set(f.frequency, p.echo.highpass);
  for (const f of [c.loopLpL, c.loopLpR]) set(f.frequency, p.echo.lowpass);
  const r = echoRouting(p);
  set(c.echoInL.gain, r.inL);
  set(c.echoInR.gain, r.inR);
  set(c.reverbHp.frequency, p.reverb.returnHighpass);
  set(c.dry.gain, p.dry);
  c.convolver.buffer = createImpulseBuffer(ctx, { decay: p.reverb.decay, preDelay: p.reverb.preDelay });
}

/** 回声/混响送量、反馈、返回增益 */
export function applyPresetLevels(c: VocalChain, p: VocalPreset, effect: number, smooth: boolean): void {
  const { ctx } = c;
  const set = (param: AudioParam, v: number) => (smooth ? target(ctx, param, v) : void (param.value = v));
  const s = sendLevels(p, effect);
  const r = echoRouting(p);
  set(c.echoSend.gain, s.echo);
  set(c.reverbSend.gain, s.reverb);
  set(c.fbLL.gain, r.ll);
  set(c.fbRR.gain, r.rr);
  set(c.fbLR.gain, r.lr);
  set(c.fbRL.gain, r.rl);
  set(c.echoOut.gain, 1);
  set(c.reverbOut.gain, 1);
}
