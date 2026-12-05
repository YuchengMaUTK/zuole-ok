import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPRESSOR_PARAMS,
  LIMITER_PARAMS,
  MAX_MIC_GAIN,
  MAX_WET_GAIN,
  MicMixer,
  buildAudioConstraints,
  createBrowserMixer,
  dryGainFor,
} from './mixer';
import { estimateLatencyMs, looksLikeBluetooth } from './devices';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings';
import { generateImpulseChannels } from './reverb';

// ---------- Web Audio mock ----------
class MockParam {
  value = 0;
  setTargetAtTime = vi.fn((v: number) => {
    this.value = v;
  });
  cancelScheduledValues = vi.fn();
}

class MockNode {
  connections: MockNode[] = [];
  disconnected = false;
  constructor(public kind: string) {}
  connect = vi.fn((n: MockNode) => {
    this.connections.push(n);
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
  createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i: number) => data[i] };
  });
}

function mockStream(label = 'MacBook Pro 麦克风') {
  const track = { kind: 'audio', label, stop: vi.fn(), getSettings: () => ({ deviceId: 'dev-1' }) };
  return { track, stream: { getTracks: () => [track], getAudioTracks: () => [track] } };
}

function setup(opts = { micVolume: 0.5, reverb: 0.4 }) {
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
    },
    opts,
  );
  return { mixer, contexts, streams, getUserMedia };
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

  it('节点连接：source → input → compressor → limiter → dry/convolver → wet → destination', () => {
    const ctx = env.contexts[0];
    const [source] = byKind(ctx, 'source');
    const [input, dry, wet] = byKind(ctx, 'gain') as MockGain[];
    const [compressor, limiter] = byKind(ctx, 'compressor');
    const [convolver] = byKind(ctx, 'convolver');

    expect((source as MockNode & { stream: unknown }).stream).toBe(env.streams[0].stream);
    expect(source.connections).toEqual([input]);
    expect(input.connections).toEqual([compressor]);
    expect(compressor.connections).toEqual([limiter]);
    expect(limiter.connections).toEqual([dry, convolver]);
    expect(convolver.connections).toEqual([wet]);
    expect(dry.connections).toEqual([ctx.destination]);
    expect(wet.connections).toEqual([ctx.destination]);
  });

  it('参数：增益、压缩、限幅、混响脉冲', () => {
    const ctx = env.contexts[0];
    const [input, dry, wet] = byKind(ctx, 'gain') as MockGain[];
    const [compressor, limiter] = byKind(ctx, 'compressor') as MockCompressor[];
    const [convolver] = byKind(ctx, 'convolver') as MockConvolver[];

    expect(input.gain.value).toBeCloseTo(0.5 * MAX_MIC_GAIN);
    expect(wet.gain.value).toBeCloseTo(0.4 * MAX_WET_GAIN);
    expect(dry.gain.value).toBeCloseTo(dryGainFor(0.4));
    for (const [node, p] of [
      [compressor, COMPRESSOR_PARAMS],
      [limiter, LIMITER_PARAMS],
    ] as const) {
      expect(node.threshold.value).toBe(p.threshold);
      expect(node.ratio.value).toBe(p.ratio);
      expect(node.attack.value).toBe(p.attack);
      expect(node.release.value).toBe(p.release);
      expect(node.knee.value).toBe(p.knee);
    }
    expect(limiter.ratio.value).toBeGreaterThanOrEqual(20);
    expect(convolver.normalize).toBe(true);
    const buf = convolver.buffer as { numberOfChannels: number; length: number };
    expect(buf.numberOfChannels).toBe(2);
    expect(buf.length).toBeGreaterThan(ctx.sampleRate); // > 1 秒
  });

  it('运行时调整音量和混响', () => {
    const ctx = env.contexts[0];
    const [input, dry, wet] = byKind(ctx, 'gain') as MockGain[];
    env.mixer.setMicVolume(1);
    env.mixer.setReverb(0);
    expect(input.gain.value).toBeCloseTo(MAX_MIC_GAIN);
    expect(wet.gain.value).toBe(0);
    expect(dry.gain.value).toBe(1);
    env.mixer.setMicVolume(5); // 越界被夹住
    expect(input.gain.value).toBeCloseTo(MAX_MIC_GAIN);
  });

  it('估算延迟 = baseLatency + outputLatency', () => {
    expect(env.mixer.latencyMs()).toBe(25);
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
      { micVolume: 0.3, reverb: 0.3 },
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
      { micVolume: 0.3, reverb: 0.3 },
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
  it('AudioContext 使用 latencyHint: interactive', async () => {
    const ctor = vi.fn(function (this: unknown, _opts: AudioContextOptions) {
      return new MockContext();
    });
    vi.stubGlobal('AudioContext', ctor);
    const s = mockStream();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => s.stream) } });
    const mixer = createBrowserMixer({ micVolume: 0.3, reverb: 0.3 });
    await mixer.start();
    expect(ctor).toHaveBeenCalledWith({ latencyHint: 'interactive' });
    await mixer.stop();
    expect(s.track.stop).toHaveBeenCalled();
    vi.unstubAllGlobals();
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
  it('默认值：监听音量偏低', () => {
    expect(loadSettings(memStorage())).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.micVolume).toBeLessThanOrEqual(0.5);
  });
  it('保存后读取', () => {
    const st = memStorage();
    const v = { deviceId: 'x', micVolume: 0.8, reverb: 0.1, accompanimentVolume: 55, headphoneTipShown: true };
    saveSettings(v, st);
    expect(loadSettings(st)).toEqual(v);
  });
  it('脏数据回退默认值并夹取范围', () => {
    const st = memStorage();
    st.setItem('ktv.mixer.v1', '{bad json');
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
    st.setItem('ktv.mixer.v1', JSON.stringify({ micVolume: 9, reverb: 'a', deviceId: 3, accompanimentVolume: 300 }));
    expect(loadSettings(st)).toMatchObject({
      micVolume: 1,
      reverb: DEFAULT_SETTINGS.reverb,
      deviceId: '',
      accompanimentVolume: 100,
    });
    st.setItem('ktv.mixer.v1', JSON.stringify({ accompanimentVolume: 'loud' }));
    expect(loadSettings(st).accompanimentVolume).toBe(DEFAULT_SETTINGS.accompanimentVolume);
  });
});

describe('脉冲响应生成', () => {
  it('确定性、立体声、尾部衰减', () => {
    const [l1, r1] = generateImpulseChannels(8000, { duration: 1 });
    const [l2] = generateImpulseChannels(8000, { duration: 1 });
    expect(l1).toEqual(l2);
    expect(l1).not.toEqual(r1);
    expect(l1.length).toBe(8000);
    const energy = (a: Float32Array, from: number, to: number) =>
      a.slice(from, to).reduce((s, x) => s + x * x, 0);
    expect(energy(l1, 0, 2000)).toBeGreaterThan(energy(l1, 6000, 8000) * 10);
    expect(Math.max(...Array.from(l1).map(Math.abs))).toBeLessThanOrEqual(1);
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
