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
