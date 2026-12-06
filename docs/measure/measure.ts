/**
 * 预设离线测量（开发用，不打包进 app）。
 *
 * 用和 app 完全相同的建链代码（src/core/mixer.ts 的 buildVocalChain + presets.ts 的数值），
 * 把合成测试信号送进 OfflineAudioContext 渲染，测回声峰、混响尾巴、预设间差别、反馈是否衰减。
 *
 * 用法：dev server 开着时打开 http://127.0.0.1:5288/docs/measure/ ，点「测量」；
 * 或在控制台 `await (await import('/docs/measure/measure.ts')).runAll()`。
 * 测试信号全是合成的（单位脉冲、200 ms 合成元音），不用任何真实录音。
 */
import { MAX_MIC_GAIN, buildVocalChain, type VocalChain } from '../../src/core/mixer';
import { PRESETS, PRESET_ORDER, sendLevels, type PresetId } from '../../src/core/presets';

const SR = 48000;
const SECONDS = 6;
/**
 * 人声实际增益：1.4 = Eason 本机存的旧刻度 0.7 × 旧上限 2。
 * 按实际增益而不是滑块位置固定，前后两次测量（MAX_MIC_GAIN 2 → 4）才可比。
 */
export const MIC_GAIN = 1.4;

type Signal = 'impulse' | 'vowel' | 'vowel-loud' | 'sine';
type Path = 'full' | 'dry' | 'echo' | 'reverb';

/** 200 ms 合成“啊”：f0 = 220 Hz 加轻微颤音，谐波按 /a/ 的共振峰（800/1200/2500 Hz）加权，Hann 包络，峰值 -10 dBFS（loud：-3 dBFS） */
function vowel(len: number, peakTo = 0.316): Float32Array {
  const out = new Float32Array(len);
  const n = Math.floor(0.2 * SR);
  const formants = [
    [800, 80, 1],
    [1200, 90, 0.5],
    [2500, 120, 0.25],
  ];
  const amp = (f: number) => formants.reduce((s, [fc, bw, g]) => s + g / (1 + ((f - fc) / bw) ** 2), 0.05);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f0 = 220 * (1 + 0.01 * Math.sin(2 * Math.PI * 5 * t));
    phase += (2 * Math.PI * f0) / SR;
    let v = 0;
    for (let h = 1; h * 220 < 5000; h++) v += amp(h * 220) * Math.sin(h * phase);
    out[i] = v * 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] *= peakTo / peak;
  return out;
}

function signal(kind: Signal, len: number): Float32Array {
  if (kind === 'vowel') return vowel(len);
  if (kind === 'vowel-loud') return vowel(len, 0.708);
  if (kind === 'sine') {
    // 1 s、220 Hz、峰值 -10 dBFS 的正弦（前后 20 ms 淡入淡出），算 THD 用
    const s = new Float32Array(len);
    const n = Math.min(len, SR);
    const f = Math.floor(0.02 * SR);
    for (let i = 0; i < n; i++) s[i] = 0.316 * Math.sin((2 * Math.PI * 220 * i) / SR) * Math.min(1, i / f, (n - i) / f);
    return s;
  }
  const s = new Float32Array(len);
  s[0] = 0.5;
  return s;
}

/** 渲染一次。path 只决定把哪几路的返回增益置 0（节点和参数仍然由 app 的建链代码设置） */
export async function render(
  preset: PresetId,
  effect: number,
  kind: Signal,
  path: Path = 'full',
  seconds = SECONDS,
  inspect?: (c: VocalChain) => void,
  opts: { gain?: number; bypassLimiter?: boolean } = {},
): Promise<[Float32Array, Float32Array]> {
  const len = Math.floor(seconds * SR);
  const ctx = new OfflineAudioContext(2, len, SR);
  const vc = buildVocalChain(ctx, { micVolume: (opts.gain ?? MIC_GAIN) / MAX_MIC_GAIN, effect, preset });
  if (path === 'dry' || path === 'reverb') vc.echoOut.gain.value = 0;
  if (path === 'dry' || path === 'echo') vc.reverbOut.gain.value = 0;
  if (path === 'echo' || path === 'reverb') vc.dry.gain.value = 0;
  inspect?.(vc);
  const buf = ctx.createBuffer(1, len, SR);
  buf.getChannelData(0).set(signal(kind, len));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(vc.input);
  if (opts.bypassLimiter) {
    // 量 tanh 之前的峰值：三路求和直接进输出，不经过软限幅
    for (const g of [vc.dry, vc.echoOut, vc.reverbOut]) {
      g.disconnect();
      g.connect(ctx.destination);
    }
  } else vc.limiter.connect(ctx.destination);
  src.start(0);
  const out = await ctx.startRendering();
  return [out.getChannelData(0).slice(), out.getChannelData(1).slice()];
}

const db = (x: number) => (x > 0 ? 10 * Math.log10(x) : -Infinity);
const energy = (ch: Float32Array[], from = 0, to = Infinity) => {
  let e = 0;
  for (const c of ch) for (let i = Math.floor(from * SR); i < Math.min(c.length, to * SR); i++) e += c[i] * c[i];
  return e;
};
const round = (x: number, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x);

/** 10 ms 窗的短时能量包络（dB，相对 ref），左右相加 */
function envelope(ch: Float32Array[], ref: number, win = 0.01): number[] {
  const n = Math.floor(win * SR);
  const out: number[] = [];
  for (let i = 0; i + n <= ch[0].length; i += n) {
    let e = 0;
    for (const c of ch) for (let j = i; j < i + n; j++) e += c[j] * c[j];
    out.push(Math.max(-90, db(e / ref)));
  }
  return out;
}

/** Schroeder 反向积分，按 -5..-25 dB 段线性拟合外推 RT60（T20）；尾巴本身的长度也给出（降到 -60 dB 的时间） */
function rt60(ch: Float32Array[]): { rt60: number; to60: number } {
  const len = ch[0].length;
  const edc = new Float64Array(len);
  let acc = 0;
  for (let i = len - 1; i >= 0; i--) {
    for (const c of ch) acc += c[i] * c[i];
    edc[i] = acc;
  }
  const total = edc[0];
  if (total <= 0) return { rt60: 0, to60: 0 };
  const at = (lvl: number) => {
    for (let i = 0; i < len; i++) if (db(edc[i] / total) <= lvl) return i / SR;
    return NaN;
  };
  const t5 = at(-5);
  const t25 = at(-25);
  return { rt60: round(((t25 - t5) * 60) / 20, 2), to60: round(at(-60), 2) };
}

/** 150–400 ms 里最强的回声峰（脉冲输入，只开回声那一路），相对干声峰的 dB */
function echoPeak(echo: Float32Array[], dryPeak: number): { t: number; db: number } | null {
  let best = 0;
  let at = 0;
  for (let i = Math.floor(0.15 * SR); i < 0.4 * SR; i++) {
    const v = Math.max(Math.abs(echo[0][i]), Math.abs(echo[1][i]));
    if (v > best) {
      best = v;
      at = i;
    }
  }
  if (best < 1e-6) return null;
  return { t: Math.round((at / SR) * 1000), db: round(20 * Math.log10(best / dryPeak)) };
}

function peakOf(ch: Float32Array[]): number {
  let p = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

export interface PresetResult {
  id: PresetId;
  name: string;
  effect: number;
  sends: { echo: number; reverb: number; feedback: number; decay: number; dry: number };
  /** 脉冲：第一个回声峰 */
  echoPeak: { t: number; db: number } | null;
  /** 脉冲：只开混响那一路的 RT60 和 -60 dB 长度 */
  reverb: { rt60: number; to60: number };
  /** 合成元音：湿声（回声 + 混响）总能量相对干声，dB */
  wetToDryDb: number;
  echoToDryDb: number;
  reverbToDryDb: number;
  /** 合成元音：元音结束后 0.2–2 s 的尾巴能量相对干声，dB */
  tailDb: number;
  /** 合成元音：整段输出能量（dB，相对 KTV 包厢） */
  totalVsKtvDb: number;
  /** 合成元音：输出波形峰值（dBFS） */
  peakDbfs: number;
  envelope: number[];
}

export async function measurePreset(id: PresetId, effect: number, ktvTotal?: number): Promise<PresetResult & { total: number }> {
  const p = PRESETS[id];
  const s = sendLevels(p, effect);
  const [impDry, impEcho, impRev] = await Promise.all([
    render(id, effect, 'impulse', 'dry'),
    render(id, effect, 'impulse', 'echo'),
    render(id, effect, 'impulse', 'reverb'),
  ]);
  const [vFull, vDry, vEcho, vRev] = await Promise.all([
    render(id, effect, 'vowel', 'full'),
    render(id, effect, 'vowel', 'dry'),
    render(id, effect, 'vowel', 'echo'),
    render(id, effect, 'vowel', 'reverb'),
  ]);
  const eDry = energy(vDry);
  const wet = vFull.map((c, k) => c.map((v, i) => v - vDry[k][i]));
  const total = energy(vFull);
  return {
    id,
    name: p.name,
    effect,
    sends: { echo: round(s.echo, 3), reverb: round(s.reverb, 3), feedback: p.echo.feedback, decay: p.reverb.decay, dry: p.dry },
    echoPeak: echoPeak(impEcho, peakOf(impDry)),
    reverb: rt60(impRev),
    wetToDryDb: round(db(energy(wet) / eDry)),
    echoToDryDb: round(db(energy(vEcho) / eDry)),
    reverbToDryDb: round(db(energy(vRev) / eDry)),
    tailDb: round(db(energy(wet, 0.2, 2.2) / eDry)),
    totalVsKtvDb: round(db(total / (ktvTotal ?? total))),
    peakDbfs: round(20 * Math.log10(peakOf(vFull))),
    envelope: envelope(vFull, energy(vDry, 0, 0.2) / 20).slice(0, 300),
    total,
  };
}

/** 两个预设输出差值的能量，相对前者输出能量（dB）。越接近 0 dB 越不一样，越负越像 */
async function pairDiff(a: PresetId, b: PresetId, effect: number): Promise<number> {
  const [x, y] = await Promise.all([render(a, effect, 'vowel'), render(b, effect, 'vowel')]);
  const d = x.map((c, k) => c.map((v, i) => v - y[k][i]));
  return round(db(energy(d) / energy(x)));
}

/** 反馈稳定性：音效拉满，脉冲输入只开回声，看 1 s、4 s、9 s 附近的能量是否一路下降 */
async function stability(id: PresetId): Promise<{ e1: number; e4: number; e9: number; decays: boolean }> {
  const out = await render(id, 1, 'impulse', 'echo', 10);
  const ref = energy(out, 0, 0.5) || 1;
  const e1 = round(db(energy(out, 0.5, 1.5) / ref));
  const e4 = round(db(energy(out, 3.5, 4.5) / ref));
  const e9 = round(db(energy(out, 8.5, 9.5) / ref));
  const decays = !(energy(out, 8.5, 9.5) > 0) || (e9 < e4 && e4 < e1);
  return { e1, e4, e9, decays };
}

export function envelopeSvg(results: PresetResult[], title: string): string {
  const W = 720;
  const H = 300;
  const L = 48;
  const B = 32;
  const colors = ['#c2410c', '#7c3aed', '#0369a1', '#4d7c0f'];
  const x = (i: number) => L + (i / 300) * (W - L - 12);
  const y = (d: number) => 12 + ((0 - Math.max(-60, Math.min(0, d))) / 60) * (H - B - 12);
  const lines = results
    .map((r, k) => {
      const pts = r.envelope.map((d, i) => `${x(i).toFixed(1)},${y(d).toFixed(1)}`).join(' ');
      return `<polyline fill="none" stroke="${colors[k]}" stroke-width="1.5" points="${pts}"/>`;
    })
    .join('');
  const grid = [0, -20, -40, -60]
    .map((d) => `<line x1="${L}" x2="${W - 12}" y1="${y(d)}" y2="${y(d)}" stroke="#ddd"/><text x="${L - 6}" y="${y(d) + 4}" font-size="11" text-anchor="end">${d} dB</text>`)
    .join('');
  const ticks = [0, 0.5, 1, 1.5, 2, 2.5, 3]
    .map((t) => `<text x="${x(t * 100)}" y="${H - 12}" font-size="11" text-anchor="middle">${t}s</text>`)
    .join('');
  const legend = results
    .map((r, k) => `<rect x="${W - 150}" y="${16 + k * 16}" width="10" height="10" fill="${colors[k]}"/><text x="${W - 135}" y="${25 + k * 16}" font-size="11">${r.name}</text>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif"><rect width="${W}" height="${H}" fill="#fff"/><text x="${L}" y="10" font-size="11">${title}</text>${grid}${ticks}${lines}${legend}</svg>`;
}

/** Goertzel：某个频率的幅度平方 */
function tone(x: Float32Array, f: number): number {
  const w = (2 * Math.PI * f) / SR;
  const c = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const s0 = x[i] + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

/** 220 Hz 正弦只走干声，0.3–0.9 s 段的 THD（2–10 次谐波，%） */
async function thd(gain: number, bypassLimiter: boolean): Promise<number> {
  const [l] = await render('ktv', 0, 'sine', 'dry', 1.2, undefined, { gain, bypassLimiter });
  const seg = l.slice(Math.floor(0.3 * SR), Math.floor(0.9 * SR));
  const f1 = tone(seg, 220);
  let h = 0;
  for (let k = 2; k <= 10; k++) h += tone(seg, 220 * k);
  return round(100 * Math.sqrt(h / f1), 2);
}

export interface HeadroomRow {
  preset: PresetId;
  gain: number;
  effect: number;
  signal: 'vowel' | 'vowel-loud';
  /** tanh 之前三路相加的峰值（dBFS），> -4.4 dBFS（0.6）才进入软限幅区 */
  preLimiterPeakDbfs: number;
  /** 软限幅之后的峰值（dBFS） */
  postPeakDbfs: number;
  /** 软限幅带来的误差能量，相对信号（dB）：越负越干净 */
  limiterErrorDb: number;
}

/** 高增益时会不会削波失真：两个有回声的预设 × 人声增益 2 / 4 × 音效 0.5 / 1 × 正常 / 大声 */
export async function headroom(): Promise<{ rows: HeadroomRow[]; thd: Record<string, number> }> {
  const rows: HeadroomRow[] = [];
  for (const preset of ['ktv', 'concert'] as const)
    for (const gain of [2, 4])
      for (const effect of [0.5, 1])
        for (const signal of ['vowel', 'vowel-loud'] as const) {
          const pre = await render(preset, effect, signal, 'full', 3, undefined, { gain, bypassLimiter: true });
          const post = await render(preset, effect, signal, 'full', 3, undefined, { gain });
          const err = post.map((c, k) => c.map((v, i) => v - pre[k][i]));
          rows.push({
            preset,
            gain,
            effect,
            signal,
            preLimiterPeakDbfs: round(20 * Math.log10(peakOf(pre))),
            postPeakDbfs: round(20 * Math.log10(peakOf(post))),
            limiterErrorDb: round(db(energy(err) / energy(pre))),
          });
        }
  const t: Record<string, number> = {};
  for (const gain of [1.4, 2, 4]) {
    t[`gain${gain}-preLimiter`] = await thd(gain, true);
    t[`gain${gain}-out`] = await thd(gain, false);
  }
  return { rows, thd: t };
}

export async function runAll(effect = 0.5) {
  const ktv = await measurePreset('ktv', effect);
  const results: Array<PresetResult & { total: number }> = [ktv];
  for (const id of PRESET_ORDER.slice(1)) results.push(await measurePreset(id, effect, ktv.total));
  const pairs: Record<string, number> = {};
  for (let i = 0; i < PRESET_ORDER.length; i++)
    for (let j = i + 1; j < PRESET_ORDER.length; j++)
      pairs[`${PRESET_ORDER[i]}-${PRESET_ORDER[j]}`] = await pairDiff(PRESET_ORDER[i], PRESET_ORDER[j], effect);
  const stable: Record<string, Awaited<ReturnType<typeof stability>>> = {};
  for (const id of PRESET_ORDER) stable[id] = await stability(id);
  const full = await Promise.all(PRESET_ORDER.map((id) => measurePreset(id, 1, ktv.total)));
  return {
    sampleRate: SR,
    micGain: MIC_GAIN,
    maxMicGain: MAX_MIC_GAIN,
    effect,
    results: results.map(({ total: _t, ...r }) => r),
    effectMax: full.map(({ total: _t, envelope: _e, ...r }) => r),
    pairs,
    stable,
    svg: envelopeSvg(results, `合成元音 200 ms，音效 ${effect}，10 ms 能量包络（相对干声平均）`),
  };
}
