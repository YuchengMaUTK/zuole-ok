/** 设备相关的纯函数工具。 */

const BLUETOOTH_PATTERNS = [/bluetooth/i, /airpods/i, /蓝牙/, /藍牙/, /beats/i, /\bbt\b/i, /buds/i, /hands-?free/i];

/** 设备名是否像蓝牙设备（蓝牙设备延迟通常较高）。 */
export function looksLikeBluetooth(label: string | undefined | null): boolean {
  if (!label) return false;
  return BLUETOOTH_PATTERNS.some((re) => re.test(label));
}

/** 估算监听延迟（毫秒）：baseLatency + outputLatency。浏览器不支持时返回 null。 */
export function estimateLatencyMs(ctx: Pick<AudioContext, 'baseLatency'> & { outputLatency?: number }): number | null {
  const base = typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : null;
  const out = typeof ctx.outputLatency === 'number' && Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
  if (base === null && !out) return null;
  return Math.round(((base ?? 0) + out) * 1000);
}

export interface AudioDeviceInfo {
  deviceId: string;
  label: string;
}

/** 列出麦克风设备。未授权时 label 可能为空，用“麦克风 N”代替。 */
export async function listAudioInputs(md: Pick<MediaDevices, 'enumerateDevices'>): Promise<AudioDeviceInfo[]> {
  const all = await md.enumerateDevices();
  return all
    .filter((d) => d.kind === 'audioinput' && d.deviceId)
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `麦克风 ${i + 1}` }));
}

/** 默认输出设备名（用于蓝牙提示），拿不到时返回空串。 */
export async function defaultOutputLabel(md: Pick<MediaDevices, 'enumerateDevices'>): Promise<string> {
  const all = await md.enumerateDevices();
  const outs = all.filter((d) => d.kind === 'audiooutput');
  return (outs.find((d) => d.deviceId === 'default') ?? outs[0])?.label ?? '';
}

/** getUserMedia 错误 → 中文提示 */
export function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '没有拿到麦克风权限。请在浏览器地址栏左侧的权限设置里允许使用麦克风，然后再试。';
    case 'NotFoundError':
      return '没有找到麦克风，请检查麦克风是否已连接。';
    case 'NotReadableError':
      return '麦克风被其他程序占用或无法读取，请关闭占用麦克风的程序后再试。';
    case 'OverconstrainedError':
      return '选择的麦克风已不可用，请重新选择设备。';
    default:
      return '打开麦克风失败，请重试。';
  }
}
