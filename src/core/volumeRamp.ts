/** 切换版本时音量的渐变：IFrame 播放器只有 setVolume，所以分几步设，最后一步一定是目标值。 */

export const VOLUME_RAMP_MS = 240;
export const VOLUME_RAMP_STEP_MS = 40;

/** 从 from 渐变到 to 的每一步音量（不含起点，含终点）；相同就只有终点一步 */
export function volumeRampSteps(from: number, to: number, durationMs = VOLUME_RAMP_MS, stepMs = VOLUME_RAMP_STEP_MS): number[] {
  const a = Number.isFinite(from) ? from : to;
  const n = Math.max(1, Math.round(durationMs / stepMs));
  if (Math.round(a) === Math.round(to)) return [Math.round(to)];
  return Array.from({ length: n }, (_, i) => Math.round(a + ((to - a) * (i + 1)) / n));
}
