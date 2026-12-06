import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPRESSOR_LOOKAHEAD_MS,
  DELAY_TAU,
  MAX_MIC_GAIN,
  MicMixer,
  SWITCH_FADE_OUT_MS,
  SWITCH_SETTLE_MS,
  buildAudioConstraints,
  createBrowserMixer,
  echoRouting,
  softClipCurve,
} from './mixer';
import { describeLatency, estimateLatencyMs, looksLikeBluetooth } from './devices';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, loadSettings, saveSettings } from './settings';
import { generateImpulseChannels } from './reverb';
import {
  DEFAULT_EFFECT,
  FILTER_Q_NO_PEAK,
  MAX_FEEDBACK,
  PRESETS,
  PRESET_ORDER,
  SEND_RESCALE,
  clampFeedback,
  effectScale,
  getPreset,
  sendLevels,
  type PresetId,
} from './presets';

// ---------- Web Audio mock ----------
class MockParam {
  value = 0;
  /** setTargetAtTime 调用记录：[目标值, 时间常数] */
  targets: Array<[number, number]> = [];
  setTargetAtTime = vi.fn((v: number, _t: number, tau: number) => {
    this.value = v;
    this.targets.push([v, tau]);
  });
  cancelAndHoldAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
}

class MockNode {
  connections: MockNode[] = [];
  disconnected = false;
  constructor(public kind: string) {}
  /** connect(目标, 输出口, 输入口) 的完整记录 */
  ports: Array<[MockNode, number | undefined, number | undefined]> = [];
  connect = vi.fn((n: MockNode, out?: number, input?: number) => {
    this.connections.push(n);
    this.ports.push([n, out, input]);
    return n;
  });
  disconnect = vi.fn(() => {
    this.connections = [];
    this.disconnected = true;
  });
}
class MockGain extends MockNode {
  gain = new MockParam();
  constructor() {
    super('gain');
  }
}
class MockCompressor extends MockNode {
  threshold = new MockParam();
  knee = new MockParam();
  ratio = new MockParam();
  attack = new MockParam();
  release = new MockParam();
  constructor() {
    super('compressor');
  }
}
class MockBiquad extends MockNode {
  type = 'lowpass';
  frequency = new MockParam();
  Q = new MockParam();
  gain = new MockParam();
  constructor() {
    super('biquad');
  }
}
class MockDelay extends MockNode {
  delayTime = new MockParam();
  constructor(public maxDelay: number) {
    super('delay');
  }
}
class MockShaper extends MockNode {
  curve: Float32Array | null = null;
  oversample = '4x';
  constructor() {
    super('shaper');
  }
}
class MockConvolver extends MockNode {
  normalize = false;
  buffer: unknown = null;
  constructor() {
    super('convolver');
  }
}

class MockContext {
  state: 'running' | 'suspended' | 'closed' = 'running';
  sampleRate = 8000;
  currentTime = 0;
  baseLatency = 0.005;
  outputLatency = 0.02;
  destination = new MockNode('destination');
  nodes: MockNode[] = [];
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  private track<T extends MockNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }
  createMediaStreamSource = vi.fn((stream: unknown) => {
    const n = this.track(new MockNode('source'));
    (n as MockNode & { stream: unknown }).stream = stream;
    return n;
  });
  createGain = vi.fn(() => this.track(new MockGain()));
  createDynamicsCompressor = vi.fn(() => this.track(new MockCompressor()));
  createConvolver = vi.fn(() => this.track(new MockConvolver()));
  createBiquadFilter = vi.fn(() => this.track(new MockBiquad()));
  createDelay = vi.fn((max: number) => this.track(new MockDelay(max)));
  createChannelMerger = vi.fn(() => this.track(new MockNode('merger')));
  createWaveShaper = vi.fn(() => this.track(new MockShaper()));
  createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i: number) => data[i] };
  });
}

function mockStream(label = 'MacBook Pro 麦克风') {
  const track: Record<string, unknown> = { kind: 'audio', label, stop: vi.fn(), getSettings: () => ({ deviceId: 'dev-1' }) };
  return { track, stream: { getTracks: () => [track], getAudioTracks: () => [track] } };
}

/** 手动放行的 wait：切预设的每一步都由测试控制 */
function manualWait() {
  const pending: Array<{ ms: number; resolve: () => void }> = [];
  const wait = vi.fn((ms: number) => new Promise<void>((resolve) => pending.push({ ms, resolve })));
  const flush = async () => {
    const p = pending.shift();
    p?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    return p?.ms;
  };
  return { wait, pending, flush };
}

function setup(opts: { micVolume: number; effect?: number; preset?: PresetId } = { micVolume: 0.5, effect: 0.5 }) {
  const w = manualWait();
  const contexts: MockContext[] = [];
  const streams: ReturnType<typeof mockStream>[] = [];
  const getUserMedia = vi.fn(async () => {
    const s = mockStream();
    streams.push(s);
    return s.stream as unknown as MediaStream;
  });
  const mixer = new MicMixer(
    {
      createContext: () => {
        const c = new MockContext();
        contexts.push(c);
        return c as unknown as AudioContext;
      },
      mediaDevices: { getUserMedia } as unknown as MediaDevices,
      wait: w.wait,
    },
    opts,
  );
  return { mixer, contexts, streams, getUserMedia, ...w };
}

/** 按建链顺序取出各节点（顺序见 mixer.ts build） */
function chainNodes(ctx: MockContext) {
  const gains = byKind(ctx, 'gain') as MockGain[];
  const biquads = byKind(ctx, 'biquad') as MockBiquad[];
  const [input, dry, echoSend, echoInL, echoInR, fbLL, fbLR, fbRL, fbRR, echoOut, reverbSend, reverbOut] = gains;
  const [highpass, lowMid, presence, highShelf, loopHpL, loopLpL, loopHpR, loopLpR, reverbHp] = biquads;
  const [delayL, delayR] = byKind(ctx, 'delay') as MockDelay[];
  return {
    source: byKind(ctx, 'source')[0],
    input,
    highpass,
    lowMid,
    presence,
    highShelf,
    compressor: byKind(ctx, 'compressor')[0] as MockCompressor,
    dry,
    echoSend,
    echoInL,
    echoInR,
    delayL,
    delayR,
    loopHpL,
    loopLpL,
    loopHpR,
    loopLpR,
    fbLL,
    fbLR,
    fbRL,
    fbRR,
    merger: byKind(ctx, 'merger')[0],
    echoOut,
    reverbSend,
    convolver: byKind(ctx, 'convolver')[0] as MockConvolver,
    reverbHp,
    reverbOut,
    limiter: byKind(ctx, 'shaper')[0] as MockShaper,
  };
}

const byKind = (ctx: MockContext, kind: string) => ctx.nodes.filter((n) => n.kind === kind);

describe('buildAudioConstraints', () => {
  it('关闭回声消除、降噪、自动增益', () => {
    expect(buildAudioConstraints()).toEqual({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
  });
  it('指定设备时使用 exact deviceId', () => {
    const c = buildAudioConstraints('abc').audio as MediaTrackConstraints;
    expect(c.deviceId).toEqual({ exact: 'abc' });
    expect(c.echoCancellation).toBe(false);
  });
});

describe('MicMixer 链路建立', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(async () => {
    env = setup();
    await env.mixer.start('dev-1');
  });

  it('用正确约束调用 getUserMedia', () => {
    expect(env.getUserMedia).toHaveBeenCalledWith(buildAudioConstraints('dev-1'));
    expect(env.mixer.running).toBe(true);
  });

  it('链路：输入增益 → EQ → 压缩 → 干声/回声/混响三路并联 → 软限幅 → 输出', () => {
    const ctx = env.contexts[0];
    const n = chainNodes(ctx);
    expect((n.source as MockNode & { stream: unknown }).stream).toBe(env.streams[0].stream);
    expect(n.source.connections).toEqual([n.input]);
    expect(n.input.connections).toEqual([n.highpass]);
    expect(n.highpass.connections).toEqual([n.lowMid]);
    expect(n.lowMid.connections).toEqual([n.presence]);
    expect(n.presence.connections).toEqual([n.highShelf]);
    expect(n.highShelf.connections).toEqual([n.compressor]);
    expect(n.compressor.connections).toEqual([n.dry, n.echoSend, n.reverbSend]);
    // 只有一个压缩器（不再用压缩器当限幅器）
    expect(byKind(ctx, 'compressor')).toHaveLength(1);
    // 干声
    expect(n.dry.connections).toEqual([n.limiter]);
    // 回声：反馈环 delay → 高通 → 低通 → 反馈增益 → delay，wet 从 delay 后面取
    expect(n.echoSend.connections).toEqual([n.echoInL, n.echoInR]);
    expect(n.echoInL.connections).toEqual([n.delayL]);
    expect(n.echoInR.connections).toEqual([n.delayR]);
    expect(n.delayL.connections).toEqual([n.loopHpL, n.merger]);
    expect(n.delayR.connections).toEqual([n.loopHpR, n.merger]);
    expect(n.delayL.ports[1]).toEqual([n.merger, 0, 0]);
    expect(n.delayR.ports[1]).toEqual([n.merger, 0, 1]);
    expect(n.loopHpL.connections).toEqual([n.loopLpL]);
    expect(n.loopLpL.connections).toEqual([n.fbLL, n.fbLR]);
    expect(n.loopLpR.connections).toEqual([n.fbRR, n.fbRL]);
    expect(n.fbLL.connections).toEqual([n.delayL]);
    expect(n.fbRL.connections).toEqual([n.delayL]);
    expect(n.fbRR.connections).toEqual([n.delayR]);
    expect(n.fbLR.connections).toEqual([n.delayR]);
    expect(n.merger.connections).toEqual([n.echoOut]);
    expect(n.echoOut.connections).toEqual([n.limiter]);
    // 混响
    expect(n.reverbSend.connections).toEqual([n.convolver]);
    expect(n.convolver.connections).toEqual([n.reverbHp]);
    expect(n.reverbHp.connections).toEqual([n.reverbOut]);
    expect(n.reverbOut.connections).toEqual([n.limiter]);
    // 软限幅 → 输出（唯一连到 destination 的节点）
    expect(n.limiter.connections).toEqual([ctx.destination]);
    expect(ctx.nodes.filter((x) => x.connections.includes(ctx.destination))).toEqual([n.limiter]);
  });

  it('默认 KTV 包厢参数生效', () => {
    const ctx = env.contexts[0];
    const n = chainNodes(ctx);
    const p = PRESETS.ktv;
    expect(env.mixer.activePreset).toBe('ktv');
    expect(n.input.gain.value).toBeCloseTo(0.5 * MAX_MIC_GAIN);
    expect([n.highpass.type, n.lowMid.type, n.presence.type, n.highShelf.type]).toEqual(['highpass', 'peaking', 'peaking', 'highshelf']);
    expect(n.highpass.frequency.value).toBe(100);
    expect([n.lowMid.frequency.value, n.lowMid.gain.value, n.lowMid.Q.value]).toEqual([300, -3, 1]);
    expect([n.presence.frequency.value, n.presence.gain.value, n.presence.Q.value]).toEqual([4000, 3, 0.8]);
    expect([n.highShelf.frequency.value, n.highShelf.gain.value]).toEqual([10000, 2]);
    expect(n.compressor.threshold.value).toBe(-24);
    expect(n.compressor.ratio.value).toBe(3);
    expect(n.compressor.knee.value).toBe(6);
    expect(n.compressor.attack.value).toBe(0.005);
    expect(n.compressor.release.value).toBe(0.15);
    // 回声：左右错开 180 / 200 ms，各自反馈
    expect(n.delayL.delayTime.value).toBe(0.18);
    expect(n.delayR.delayTime.value).toBe(0.2);
    expect([n.fbLL.gain.value, n.fbRR.gain.value, n.fbLR.gain.value, n.fbRL.gain.value]).toEqual([0.3, 0.3, 0, 0]);
    expect([n.loopLpL.type, n.loopHpL.type]).toEqual(['lowpass', 'highpass']);
    expect(n.loopLpL.frequency.value).toBe(4000);
    expect(n.loopHpL.frequency.value).toBe(250);
    // 回路和高通的 Q 都是 -3.01 dB（无峰，不会自激）
    for (const f of [n.highpass, n.loopHpL, n.loopLpL, n.loopHpR, n.loopLpR, n.reverbHp]) expect(f.Q.value).toBe(FILTER_Q_NO_PEAK);
    // 送量 = 预设值 × 音效倍数（默认 0.5 → 1 倍）
    expect(n.echoSend.gain.value).toBeCloseTo(p.echo.send);
    expect(n.reverbSend.gain.value).toBeCloseTo(p.reverb.send);
    expect(n.dry.gain.value).toBe(1);
    expect(n.reverbHp.frequency.value).toBe(200);
    // 混响 IR：立体声、长度 = 预延时 + 衰减时间
    expect(n.convolver.normalize).toBe(true);
    const buf = n.convolver.buffer as { numberOfChannels: number; length: number };
    expect(buf.numberOfChannels).toBe(2);
    expect(buf.length).toBe(Math.floor(ctx.sampleRate * 0.025) + Math.floor(ctx.sampleRate * 1.8));
    // 软限幅：WaveShaper，不开过采样（零延迟）
    expect(n.limiter.oversample).toBe('none');
    expect(n.limiter.curve).toBeInstanceOf(Float32Array);
    for (const d of [n.delayL, n.delayR]) expect(d.maxDelay).toBeGreaterThanOrEqual(0.3);
  });

  it('运行时调整人声音量和整体效果量（回声、混响按比例一起变）', () => {
    const ctx = env.contexts[0];
    const n = chainNodes(ctx);
    env.mixer.setMicVolume(1);
    expect(n.input.gain.value).toBeCloseTo(MAX_MIC_GAIN);
    env.mixer.setMicVolume(5); // 越界被夹住
    expect(n.input.gain.value).toBeCloseTo(MAX_MIC_GAIN);
    env.mixer.setEffect(1);
    expect(n.echoSend.gain.value).toBeCloseTo(PRESETS.ktv.echo.send * 2);
    expect(n.reverbSend.gain.value).toBeCloseTo(PRESETS.ktv.reverb.send * 2);
    env.mixer.setEffect(0.25);
    expect(n.echoSend.gain.value / n.reverbSend.gain.value).toBeCloseTo(PRESETS.ktv.echo.send / PRESETS.ktv.reverb.send);
    env.mixer.setEffect(0);
    expect(n.echoSend.gain.value).toBe(0);
    expect(n.reverbSend.gain.value).toBe(0);
    // 改参数先 hold 住当前值，避免跳变
    expect(n.echoSend.gain.cancelAndHoldAtTime).toHaveBeenCalled();
  });

  it('估算延迟：输出侧 = baseLatency + outputLatency + 压缩器 look-ahead', () => {
    expect(env.mixer.latencyMs()).toBe(25 + COMPRESSOR_LOOKAHEAD_MS);
    expect(env.mixer.inputLatencyMs()).toBeNull();
    env.streams[0].track.stats = { latency: 12.4 };
    expect(env.mixer.inputLatencyMs()).toBe(12);
  });

  it('关麦：断开所有节点、停止 track、关闭 context', async () => {
    const ctx = env.contexts[0];
    await env.mixer.stop();
    expect(env.mixer.running).toBe(false);
    for (const n of ctx.nodes) expect(n.disconnect).toHaveBeenCalled();
    expect(env.streams[0].track.stop).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(env.mixer.latencyMs()).toBeNull();
    // 重复 stop 无副作用
    await env.mixer.stop();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('切换设备：先拆除旧链路再建新链路', async () => {
    await env.mixer.start('dev-2');
    expect(env.streams[0].track.stop).toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
    expect(env.contexts).toHaveLength(2);
    expect(env.getUserMedia).toHaveBeenLastCalledWith(buildAudioConstraints('dev-2'));
    expect(env.streams[1].track.stop).not.toHaveBeenCalled();
    expect(env.mixer.running).toBe(true);
  });
});

describe('MicMixer 异常与并发', () => {
  it('权限被拒绝时抛出错误且不残留状态', async () => {
    const env = setup();
    env.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await expect(env.mixer.start()).rejects.toThrow('denied');
    expect(env.mixer.running).toBe(false);
    expect(env.contexts).toHaveLength(0);
  });

  it('建链失败时停止 track 并关闭 context', async () => {
    const env = setup();
    const mixer = new MicMixer(
      {
        createContext: () => {
          const c = new MockContext();
          c.createConvolver = vi.fn(() => {
            throw new Error('boom');
          });
          env.contexts.push(c);
          return c as unknown as AudioContext;
        },
        mediaDevices: { getUserMedia: env.getUserMedia } as unknown as MediaDevices,
      },
      { micVolume: 0.3, effect: 0.3 },
    );
    await expect(mixer.start()).rejects.toThrow('boom');
    expect(env.streams[0].track.stop).toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
    expect(mixer.running).toBe(false);
  });

  it('suspended 的 context 会被 resume', async () => {
    const env = setup();
    const mixer = new MicMixer(
      {
        createContext: () => {
          const c = new MockContext();
          c.state = 'suspended';
          env.contexts.push(c);
          return c as unknown as AudioContext;
        },
        mediaDevices: { getUserMedia: env.getUserMedia } as unknown as MediaDevices,
      },
      { micVolume: 0.3, effect: 0.3 },
    );
    await mixer.start();
    expect(env.contexts[0].resume).toHaveBeenCalled();
  });

  it('start 后立即 stop（未 await）最终为关闭状态，track 被停止', async () => {
    const env = setup();
    const p1 = env.mixer.start();
    const p2 = env.mixer.stop();
    await Promise.all([p1, p2]);
    expect(env.mixer.running).toBe(false);
    expect(env.streams[0].track.stop).toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
  });
});

describe('createBrowserMixer', () => {
  it('AudioContext 使用 latencyHint: 0（尽量小的输出缓冲）', async () => {
    const ctor = vi.fn(function (this: unknown, _opts: AudioContextOptions) {
      return new MockContext();
    });
    vi.stubGlobal('AudioContext', ctor);
    const s = mockStream();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => s.stream) } });
    const mixer = createBrowserMixer({ micVolume: 0.3, effect: 0.3 });
    await mixer.start();
    expect(ctor).toHaveBeenCalledWith({ latencyHint: 0 });
    await mixer.stop();
    expect(s.track.stop).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('切预设：先渐变到 0，改完再渐变回来', () => {
  it('KTV 包厢 → 演唱会：fade out → 改参数（delayTime 用 setTargetAtTime）→ fade in', async () => {
    const env = setup({ micVolume: 0.5, effect: DEFAULT_EFFECT, preset: 'ktv' });
    await env.mixer.start();
    const ctx = env.contexts[0];
    const n = chainNodes(ctx);
    const switching = env.mixer.setPreset('concert');

    // 第一步：回声/混响返回、送量、反馈都渐变到 0；delayTime 还没动
    for (const g of [n.echoOut, n.reverbOut, n.echoSend, n.reverbSend, n.fbLL, n.fbRR]) expect(g.gain.value).toBe(0);
    expect(n.echoOut.gain.setTargetAtTime).toHaveBeenCalled();
    expect(n.delayL.delayTime.value).toBe(0.18);
    expect(n.delayL.delayTime.setTargetAtTime).not.toHaveBeenCalled();
    expect(n.dry.gain.value).toBe(1); // 干声不断
    expect(env.mixer.activePreset).toBe('ktv');

    // 第二步：wet 为 0 时改参数；delayTime 用 setTargetAtTime 平滑过去
    expect(await env.flush()).toBe(SWITCH_FADE_OUT_MS);
    expect(env.mixer.activePreset).toBe('concert');
    expect(n.delayL.delayTime.targets).toEqual([[0.28, DELAY_TAU]]);
    expect(n.delayR.delayTime.targets).toEqual([[0.28, DELAY_TAU]]);
    expect(n.loopLpL.frequency.value).toBe(3500);
    expect(n.dry.gain.value).toBe(0.9);
    expect((n.convolver.buffer as { length: number }).length).toBe(Math.floor(ctx.sampleRate * 0.04) + Math.floor(ctx.sampleRate * 3));
    expect(n.echoOut.gain.value).toBe(0); // 还没渐变回来
    expect(n.echoInR.gain.value).toBe(0); // ping-pong：只从左边进

    // 第三步：渐变回来；ping-pong 交叉反馈
    expect(await env.flush()).toBe(SWITCH_SETTLE_MS);
    await switching;
    expect(n.echoOut.gain.value).toBe(1);
    expect(n.reverbOut.gain.value).toBe(1);
    expect(n.echoSend.gain.value).toBeCloseTo(PRESETS.concert.echo.send);
    expect(n.reverbSend.gain.value).toBeCloseTo(PRESETS.concert.reverb.send);
    expect([n.fbLL.gain.value, n.fbRR.gain.value, n.fbLR.gain.value, n.fbRL.gain.value]).toEqual([0, 0, 0.35, 0.35]);
    // 全程没有直接赋值跳变：返回增益只经过 setTargetAtTime
    expect(n.echoOut.gain.targets.map((t) => t[0])).toEqual([0, 1]);
  });

  it('依次切四个预设：信号通路上（麦克风能走到输出的）那些节点的参数和 IR 真的变了；“音效”也改到同一批节点', async () => {
    const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
    await env.mixer.start();
    const ctx = env.contexts[0];
    const n = chainNodes(ctx);
    // 从麦克风源出发能到达的节点
    const reach = new Set<MockNode>();
    const walk = (x: MockNode) => {
      if (reach.has(x)) return;
      reach.add(x);
      x.connections.forEach(walk);
    };
    walk(n.source);
    expect(reach.has(ctx.destination)).toBe(true);
    for (const x of [n.echoSend, n.delayL, n.delayR, n.fbLL, n.fbLR, n.convolver, n.reverbSend, n.dry, n.limiter]) expect(reach.has(x)).toBe(true);
    // 整个 context 里只有这一套 delay / convolver（不存在“改了另一套没接上的节点”）
    expect(byKind(ctx, 'delay')).toEqual([n.delayL, n.delayR]);
    expect(byKind(ctx, 'convolver')).toEqual([n.convolver]);

    let lastIr = n.convolver.buffer;
    for (const id of ['concert', 'studio', 'natural', 'ktv'] as const) {
      const p = PRESETS[id];
      const sw = env.mixer.setPreset(id);
      await env.flush();
      await env.flush();
      await sw;
      expect(env.mixer.activePreset).toBe(id);
      expect(n.delayL.delayTime.value).toBeCloseTo(p.echo.delayL);
      expect(n.delayR.delayTime.value).toBeCloseTo(p.echo.pingPong ? p.echo.delayL : p.echo.delayR);
      expect(n.echoSend.gain.value).toBeCloseTo(p.echo.send);
      expect(n.reverbSend.gain.value).toBeCloseTo(p.reverb.send);
      const r = echoRouting(p);
      expect([n.fbLL.gain.value, n.fbRR.gain.value, n.fbLR.gain.value, n.fbRL.gain.value]).toEqual([r.ll, r.rr, r.lr, r.rl]);
      expect(n.dry.gain.value).toBe(p.dry);
      expect(n.convolver.buffer).not.toBe(lastIr); // 换了一个新 IR
      expect((n.convolver.buffer as { length: number }).length).toBe(
        Math.floor(ctx.sampleRate * p.reverb.preDelay) + Math.floor(ctx.sampleRate * p.reverb.decay),
      );
      lastIr = n.convolver.buffer;
      // “音效”拉满：同一批节点上的送量翻倍
      env.mixer.setEffect(1);
      expect(n.echoSend.gain.value).toBeCloseTo(p.echo.send * 2);
      expect(n.reverbSend.gain.value).toBeCloseTo(p.reverb.send * 2);
      env.mixer.setEffect(0.5);
    }
  });

  it('切换中调“音效”不会提前把 wet 拉回来，渐变回来时用新值', async () => {
    const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
    await env.mixer.start();
    const n = chainNodes(env.contexts[0]);
    const switching = env.mixer.setPreset('studio');
    env.mixer.setEffect(1);
    expect(n.reverbSend.gain.value).toBe(0);
    await env.flush();
    await env.flush();
    await switching;
    expect(n.reverbSend.gain.value).toBeCloseTo(PRESETS.studio.reverb.send * 2);
    expect(n.echoSend.gain.value).toBe(0); // 录音棚不加回声
  });

  it('连续快速切换：只有最后一次生效', async () => {
    const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
    await env.mixer.start();
    const n = chainNodes(env.contexts[0]);
    const a = env.mixer.setPreset('concert');
    const b = env.mixer.setPreset('natural');
    await env.flush(); // a 的 fade out 结束 → 发现已被取代，放弃
    await a;
    expect(env.mixer.activePreset).toBe('ktv');
    await env.flush(); // b 改参数
    await env.flush(); // b fade in
    await b;
    expect(env.mixer.activePreset).toBe('natural');
    expect(n.reverbOut.gain.value).toBe(1);
    expect(n.lowMid.gain.value).toBe(0);
  });

  it('切到同一个预设什么也不做；没开麦时只记下来，下次开麦直接用', async () => {
    const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
    await env.mixer.setPreset('studio');
    expect(env.wait).not.toHaveBeenCalled();
    await env.mixer.start();
    expect(env.mixer.activePreset).toBe('studio');
    expect(chainNodes(env.contexts[0]).echoSend.gain.value).toBe(0);
    await env.mixer.setPreset('studio');
    expect(env.wait).not.toHaveBeenCalled();
  });

  it('切换中关麦：不再碰已拆除的节点', async () => {
    const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
    await env.mixer.start();
    const n = chainNodes(env.contexts[0]);
    const switching = env.mixer.setPreset('concert');
    await env.mixer.stop();
    await env.flush();
    await switching;
    expect(n.delayL.delayTime.setTargetAtTime).not.toHaveBeenCalled();
    expect(env.mixer.activePreset).toBeNull();
  });
});

describe('预设数值（report §0.2）', () => {
  it('四个预设，默认 KTV 包厢', () => {
    expect(PRESET_ORDER).toEqual(['ktv', 'concert', 'studio', 'natural']);
    expect(PRESET_ORDER.map((id) => PRESETS[id].name)).toEqual(['KTV 包厢', '演唱会', '录音棚', '原声']);
    expect(DEFAULT_SETTINGS.preset).toBe('ktv');
    expect(getPreset('nope').id).toBe('ktv');
  });
  it.each([
    // id, 高通, 中低频 dB, 提亮 dB, 高架 dB, 阈值, 比率, attack, release, 回声 L/R, 反馈, 回声送, 混响衰减, 预延时, 混响送, 干声
    // 2026-12：回声/混响送量统一是旧版的 2 倍（SEND_RESCALE）
    ['ktv', 100, -3, 3, 2, -24, 3, 0.005, 0.15, 0.18, 0.2, 0.3, 0.5, 1.8, 0.025, 0.4, 1.0],
    ['concert', 100, -2, 2, 2, -24, 3, 0.005, 0.15, 0.28, 0.28, 0.35, 0.4, 3.0, 0.04, 0.6, 0.9],
    ['studio', 90, -3, 2, 1, -22, 3, 0.005, 0.12, 0.18, 0.2, 0, 0, 0.9, 0.02, 0.2, 1.0],
    ['natural', 100, 0, 0, 0, -20, 2, 0.01, 0.15, 0.18, 0.2, 0, 0, 0.5, 0.01, 0.12, 1.0],
  ] as const)('%s', (id, hp, lm, pr, hs, th, ra, at, re, dl, dr, fb, es, rd, pd, rs, dry) => {
    const p = PRESETS[id];
    expect(p.eq.highpass).toBe(hp);
    expect(p.eq.lowMid.gain).toBe(lm);
    expect(p.eq.presence.gain).toBe(pr);
    expect(p.eq.highShelf.gain).toBe(hs);
    expect(p.compressor).toMatchObject({ threshold: th, ratio: ra, knee: 6, attack: at, release: re });
    expect([p.echo.delayL, p.echo.delayR]).toEqual([dl, dr]);
    expect(p.echo.feedback).toBe(fb);
    expect(p.echo.send).toBe(es);
    expect([p.reverb.decay, p.reverb.preDelay, p.reverb.send, p.reverb.returnHighpass]).toEqual([rd, pd, rs, 200]);
    expect(p.dry).toBe(dry);
  });
  it('只有演唱会用 ping-pong；回声回路高切/低切', () => {
    expect(PRESET_ORDER.filter((id) => PRESETS[id].echo.pingPong)).toEqual(['concert']);
    expect([PRESETS.ktv.echo.lowpass, PRESETS.ktv.echo.highpass]).toEqual([4000, 250]);
    expect([PRESETS.concert.echo.lowpass, PRESETS.concert.echo.highpass]).toEqual([3500, 250]);
  });
  it('反馈上限 0.7：所有预设都不超过，超出的值会被夹住', () => {
    expect(MAX_FEEDBACK).toBe(0.7);
    for (const id of PRESET_ORDER) expect(PRESETS[id].echo.feedback).toBeLessThanOrEqual(MAX_FEEDBACK);
    expect(clampFeedback(0.95)).toBe(0.7);
    expect(clampFeedback(-1)).toBe(0);
    expect(clampFeedback(NaN)).toBe(0);
    const hot = { ...PRESETS.ktv, echo: { ...PRESETS.ktv.echo, feedback: 1.2 } };
    expect(echoRouting(hot).ll).toBe(0.7);
    expect(echoRouting({ ...hot, echo: { ...hot.echo, pingPong: true } }).lr).toBe(0.7);
  });
  it('建链时反馈也被夹到 0.7 以内', async () => {
    const original = PRESETS.ktv.echo.feedback;
    PRESETS.ktv.echo.feedback = 0.99;
    try {
      const env = setup({ micVolume: 0.5, effect: 0.5, preset: 'ktv' });
      await env.mixer.start();
      const n = chainNodes(env.contexts[0]);
      expect(n.fbLL.gain.value).toBe(MAX_FEEDBACK);
      expect(n.fbRR.gain.value).toBe(MAX_FEEDBACK);
    } finally {
      PRESETS.ktv.echo.feedback = original;
    }
  });
  it('“音效”量：0.5 = 预设原值，0 = 关，1 = 两倍', () => {
    expect(effectScale(0.5)).toBe(1);
    expect(effectScale(0)).toBe(0);
    expect(effectScale(1)).toBe(2);
    expect(effectScale(9)).toBe(2);
    expect(sendLevels(PRESETS.ktv, 0.5)).toEqual({ echo: 0.5, reverb: 0.4 });
    expect(sendLevels(PRESETS.ktv, 1)).toEqual({ echo: 1, reverb: 0.8 });
    // 新的 0.5 = 旧版拉满；预设之间比例不变（录音棚、原声仍然没有回声、混响更少）
    expect(SEND_RESCALE).toBe(2);
    expect(PRESETS.studio.reverb.send).toBeLessThan(PRESETS.ktv.reverb.send);
    expect(PRESETS.natural.reverb.send).toBeLessThan(PRESETS.studio.reverb.send);
  });
});

describe('软限幅曲线', () => {
  it('小信号线性、单调、不超过 ±1、对称', () => {
    const c = softClipCurve(2049);
    const at = (x: number) => c[Math.round(((x + 1) / 2) * (c.length - 1))];
    expect(at(0)).toBeCloseTo(0);
    expect(at(0.3)).toBeCloseTo(0.3, 2);
    expect(at(1)).toBeLessThan(1);
    expect(at(1)).toBeGreaterThan(0.85);
    expect(at(-1)).toBeCloseTo(-at(1));
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
  });
});

describe('设备与延迟工具', () => {
  it.each(['AirPods Pro', 'JBL Bluetooth Speaker', '我的蓝牙耳机', 'Galaxy Buds2', 'Beats Studio'])(
    '%s 识别为蓝牙',
    (l) => expect(looksLikeBluetooth(l)).toBe(true),
  );
  it.each(['MacBook Pro 麦克风', 'Built-in Microphone', 'USB Audio Device', '', undefined])(
    '%s 不是蓝牙',
    (l) => expect(looksLikeBluetooth(l)).toBe(false),
  );
  it('describeLatency：如实给估计区间，算上麦克风输入延迟', () => {
    expect(describeLatency(null, null)).toBeNull();
    expect(describeLatency(24, null)).toBe('约 30–40 毫秒（估计）'); // 输入延迟按 10 ms 估
    expect(describeLatency(24, 20)).toBe('约 40–50 毫秒（估计）');
  });
  it('estimateLatencyMs', () => {
    expect(estimateLatencyMs({ baseLatency: 0.01, outputLatency: 0.03 })).toBe(40);
    expect(estimateLatencyMs({ baseLatency: 0.01 })).toBe(10);
    expect(estimateLatencyMs({ baseLatency: undefined as unknown as number })).toBeNull();
  });
});

describe('设置持久化', () => {
  function memStorage() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  }
  it('新用户默认值：伴奏 80、人声 0.5（增益 2）、KTV 包厢、音效 0.5', () => {
    expect(loadSettings(memStorage())).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({ accompanimentVolume: 80, micVolume: 0.5, preset: 'ktv', effect: 0.5 });
    expect(DEFAULT_SETTINGS.micVolume * MAX_MIC_GAIN).toBe(2);
  });
  it('旧版（无 version）设置迁移到新刻度：滑块位置变了，实际人声增益和回声/混响送量不变', () => {
    const st = memStorage();
    // Eason 本机：人声 0.7（旧增益 1.4）、音效 0.5、伴奏 60
    st.setItem('ktv.mixer.v1', JSON.stringify({ deviceId: 'd', micVolume: 0.7, effect: 0.5, preset: 'concert', accompanimentVolume: 60, headphoneTipShown: true }));
    const s = loadSettings(st);
    expect(s).toMatchObject({ deviceId: 'd', preset: 'concert', accompanimentVolume: 60, headphoneTipShown: true });
    expect(s.micVolume).toBeCloseTo(0.35);
    expect(s.effect).toBeCloseTo(0.25);
    expect(s.micVolume * MAX_MIC_GAIN).toBeCloseTo(0.7 * 2); // 旧版 MAX_MIC_GAIN = 2
    // 每个预设的实际送量和旧版一样（旧送量 = 新送量 / SEND_RESCALE，旧倍数 = 0.5 × 2）
    for (const id of PRESET_ORDER) {
      const now = sendLevels(PRESETS[id], s.effect);
      expect(now.echo).toBeCloseTo((PRESETS[id].echo.send / SEND_RESCALE) * 1);
      expect(now.reverb).toBeCloseTo((PRESETS[id].reverb.send / SEND_RESCALE) * 1);
    }
    // 旧版拉满 → 新版正好在中间
    st.setItem('ktv.mixer.v1', JSON.stringify({ micVolume: 1, effect: 1 }));
    expect(loadSettings(st)).toMatchObject({ micVolume: 0.5, effect: 0.5 });
    // 更早的存档没有 effect 字段：用新默认值
    st.setItem('ktv.mixer.v1', JSON.stringify({ deviceId: '', micVolume: 0.35, reverb: 0.3, accompanimentVolume: 80, headphoneTipShown: true }));
    expect(loadSettings(st)).toMatchObject({ micVolume: 0.175, accompanimentVolume: 80, preset: 'ktv', effect: DEFAULT_EFFECT });
  });
  it('迁移只做一次：保存时写入 version，再读不会再减半', () => {
    const st = memStorage();
    st.setItem('ktv.mixer.v1', JSON.stringify({ micVolume: 0.7, effect: 0.5, accompanimentVolume: 60 }));
    const s = loadSettings(st);
    saveSettings(s, st);
    expect(JSON.parse(st.getItem('ktv.mixer.v1')!).version).toBe(SETTINGS_VERSION);
    expect(loadSettings(st)).toEqual(s);
    saveSettings(loadSettings(st), st);
    expect(loadSettings(st).micVolume).toBeCloseTo(0.35);
  });
  it('保存后读取', () => {
    const st = memStorage();
    const v = { deviceId: 'x', micVolume: 0.8, effect: 0.1, preset: 'concert' as const, accompanimentVolume: 55, headphoneTipShown: true };
    saveSettings(v, st);
    expect(loadSettings(st)).toEqual(v);
  });
  it('脏数据回退默认值并夹取范围', () => {
    const st = memStorage();
    st.setItem('ktv.mixer.v1', '{bad json');
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
    st.setItem('ktv.mixer.v1', JSON.stringify({ version: 2, micVolume: 9, effect: 'a', preset: 'disco', deviceId: 3, accompanimentVolume: 300 }));
    expect(loadSettings(st)).toMatchObject({
      micVolume: 1,
      effect: DEFAULT_SETTINGS.effect,
      preset: 'ktv',
      deviceId: '',
      accompanimentVolume: 100,
    });
    st.setItem('ktv.mixer.v1', JSON.stringify({ accompanimentVolume: 'loud' }));
    expect(loadSettings(st).accompanimentVolume).toBe(DEFAULT_SETTINGS.accompanimentVolume);
  });
});

describe('脉冲响应生成（代码生成，不打包 IR 文件）', () => {
  const energy = (a: Float32Array, from: number, to: number) => a.slice(from, to).reduce((s, x) => s + x * x, 0);
  it('确定性、立体声、长度 = 预延时 + 衰减时间、尾部衰减', () => {
    const [l1, r1] = generateImpulseChannels(8000, { decay: 1, preDelay: 0.025 });
    const [l2] = generateImpulseChannels(8000, { decay: 1, preDelay: 0.025 });
    expect(l1).toEqual(l2);
    expect(l1).not.toEqual(r1);
    expect(l1.length).toBe(200 + 8000);
    expect(energy(l1, 200, 2200)).toBeGreaterThan(energy(l1, 6200, 8200) * 100);
    expect(Math.max(...Array.from(l1).map(Math.abs))).toBeLessThanOrEqual(1);
  });
  it('预延时之前是静音', () => {
    const [l, r] = generateImpulseChannels(8000, { decay: 0.5, preDelay: 0.04 });
    expect(energy(l, 0, 320)).toBe(0);
    expect(energy(r, 0, 320)).toBe(0);
  });
  it('衰减时间越长尾音越长', () => {
    expect(generateImpulseChannels(8000, { decay: 3, preDelay: 0 })[0].length).toBe(24000);
    expect(generateImpulseChannels(8000, { decay: 0.5, preDelay: 0 })[0].length).toBe(4000);
  });
  it('高频比低频衰减得快：后段的高频占比明显低于前段', () => {
    const sr = 48000;
    const [l] = generateImpulseChannels(sr, { decay: 1.8, preDelay: 0 });
    // 一阶差分近似高频能量，与总能量比较
    const hfRatio = (from: number, to: number) => {
      let hf = 0;
      let all = 0;
      for (let i = from + 1; i < to; i++) {
        hf += (l[i] - l[i - 1]) ** 2;
        all += l[i] ** 2;
      }
      return hf / all;
    };
    const early = hfRatio(Math.floor(sr * 0.1), Math.floor(sr * 0.3));
    const late = hfRatio(Math.floor(sr * 1.2), Math.floor(sr * 1.6));
    expect(late).toBeLessThan(early * 0.5);
  });
  it('开头有稀疏的早期反射（左右位置不同）', () => {
    const sr = 48000;
    const [l, r] = generateImpulseChannels(sr, { decay: 1.8, preDelay: 0.02 });
    const peakIdx = (a: Float32Array) => {
      let best = 0;
      for (let i = 0; i < Math.floor(sr * 0.1); i++) if (Math.abs(a[i]) > Math.abs(a[best])) best = i;
      return best;
    };
    const pl = peakIdx(l);
    // 最强的早期反射落在预延时之后 4–70 ms 内，且明显高于周围的尾音
    expect(pl).toBeGreaterThanOrEqual(Math.floor(sr * 0.024));
    expect(pl).toBeLessThanOrEqual(Math.floor(sr * 0.09));
    const around = l.slice(pl + 50, pl + 500).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    expect(Math.abs(l[pl])).toBeGreaterThan(around * 1.5);
    expect(peakIdx(r)).not.toBe(pl);
  });
});

describe('设备列表与错误提示', async () => {
  const { listAudioInputs, defaultOutputLabel, micErrorMessage } = await import('./devices');
  const md = {
    enumerateDevices: async () =>
      [
        { kind: 'audioinput', deviceId: 'default', label: '' },
        { kind: 'audioinput', deviceId: 'usb', label: 'USB Mic' },
        { kind: 'videoinput', deviceId: 'cam', label: 'Cam' },
        { kind: 'audiooutput', deviceId: 'default', label: 'AirPods Pro' },
        { kind: 'audioinput', deviceId: '', label: '' },
      ] as MediaDeviceInfo[],
  };
  it('只列出麦克风，空名称有占位', async () => {
    expect(await listAudioInputs(md)).toEqual([
      { deviceId: 'default', label: '麦克风 1' },
      { deviceId: 'usb', label: 'USB Mic' },
    ]);
  });
  it('默认输出设备名', async () => {
    expect(await defaultOutputLabel(md)).toBe('AirPods Pro');
  });
  it('错误提示为中文', () => {
    expect(micErrorMessage({ name: 'NotAllowedError' })).toContain('权限');
    expect(micErrorMessage({ name: 'NotFoundError' })).toContain('没有找到');
    expect(micErrorMessage(new Error('x'))).toContain('失败');
  });
});
