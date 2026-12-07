import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createBrowserMixer, type MicMixer } from '../core/mixer';
import { describeLatency, defaultOutputLabel, listAudioInputs, looksLikeBluetooth, micErrorMessage, type AudioDeviceInfo } from '../core/devices';
import type { MixerSettings } from '../core/settings';
import type { PresetId } from '../core/presets';
import { isMobileDevice } from '../core/mobile';

export const micSupported =
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined';

/** 第一次开麦时的轻提示显示多久（手机上的提示长一点，多停一会儿） */
const TIP_MS = isMobileDevice(typeof navigator !== 'undefined' ? navigator : undefined) ? 6500 : 4000;

export interface MicState {
  supported: boolean;
  on: boolean;
  busy: boolean;
  error: string | null;
  devices: AudioDeviceInfo[];
  /** 监听延迟的如实说法（估计区间），没开麦时为 null */
  latency: string | null;
  bluetooth: boolean;
  /** 第一次开麦：显示“建议戴耳机唱”几秒 */
  tip: boolean;
  toggle: () => void;
  setDevice: (deviceId: string) => void;
  setVolume: (v: number) => void;
  setEffect: (v: number) => void;
  setPreset: (id: PresetId) => void;
  clearError: () => void;
}

/**
 * 本地麦克风监听（麦克风 → 增益 → EQ → 压缩 → 干声 + 回声 + 混响 → 软限幅 → 输出）。
 * 由演唱页持有；演唱页回首页时只是隐藏，不卸载，所以麦克风 track 保持同一条。
 */
export function useMic(settings: MixerSettings, setSettings: Dispatch<SetStateAction<MixerSettings>>): MicState {
  const mixerRef = useRef<MicMixer | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [latency, setLatency] = useState<string | null>(null);
  const [activeLabel, setActiveLabel] = useState('');
  const [outputLabel, setOutputLabel] = useState('');
  const [tip, setTip] = useState(false);
  /** 每次打开/关闭递增，用来丢弃已被取消的打开请求 */
  const attemptRef = useRef(0);

  if (!mixerRef.current && micSupported) {
    mixerRef.current = createBrowserMixer({ micVolume: settings.micVolume, effect: settings.effect, preset: settings.preset });
    // 仅开发模式：方便在控制台检查 __ktvMixer.activeTrack（切歌、回首页再继续后应仍是同一个 live track）
    if (import.meta.env.DEV) (window as unknown as { __ktvMixer?: MicMixer }).__ktvMixer = mixerRef.current;
  }

  const refreshDevices = useCallback(async () => {
    if (!micSupported) return;
    try {
      setDevices(await listAudioInputs(navigator.mediaDevices));
      setOutputLabel(await defaultOutputLabel(navigator.mediaDevices));
    } catch {
      // 忽略
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
    if (!micSupported) return;
    navigator.mediaDevices.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);

  // 页面关闭（演唱页卸载）：拆除链路并停止 track
  useEffect(() => {
    const mixer = mixerRef.current;
    return () => {
      void mixer?.stop();
    };
  }, []);

  useEffect(() => {
    if (!on) {
      setLatency(null);
      return;
    }
    const update = () => {
      const m = mixerRef.current;
      setLatency(m ? describeLatency(m.latencyMs(), m.inputLatencyMs()) : null);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [on]);

  useEffect(() => {
    if (!tip) return;
    const id = window.setTimeout(() => setTip(false), TIP_MS);
    return () => window.clearTimeout(id);
  }, [tip]);

  const open = useCallback(
    async (deviceId: string) => {
      const mixer = mixerRef.current;
      if (!mixer) return;
      const attempt = ++attemptRef.current;
      setBusy(true);
      setError(null);
      try {
        try {
          await mixer.start(deviceId || undefined);
        } catch (err) {
          // 保存的设备已拔掉 → 退回默认设备
          if (deviceId && (err as { name?: string })?.name === 'OverconstrainedError') {
            await mixer.start();
            setSettings((s) => ({ ...s, deviceId: '' }));
          } else {
            throw err;
          }
        }
        if (attempt !== attemptRef.current) return; // 等待授权期间被取消
        setOn(true);
        setActiveLabel(mixer.activeTrack?.label ?? '');
        await refreshDevices(); // 授权后才能拿到设备名
      } catch (err) {
        if (attempt !== attemptRef.current) return;
        console.warn('[ktv] 打开麦克风失败', err);
        setOn(false);
        setError(micErrorMessage(err));
      } finally {
        if (attempt === attemptRef.current) setBusy(false);
      }
    },
    [refreshDevices, setSettings],
  );

  const close = useCallback(async () => {
    const attempt = ++attemptRef.current;
    setOn(false);
    setActiveLabel('');
    setBusy(false);
    await mixerRef.current?.stop();
    if (attempt === attemptRef.current) setOn(false);
  }, []);

  const toggle = useCallback(() => {
    if (on || busy) return void close(); // 等待授权时再按一次 = 取消
    if (!settings.headphoneTipShown) {
      setTip(true);
      setSettings((s) => ({ ...s, headphoneTipShown: true }));
    }
    void open(settings.deviceId);
  }, [on, busy, close, open, settings.deviceId, settings.headphoneTipShown, setSettings]);

  const setDevice = useCallback(
    (deviceId: string) => {
      setSettings((s) => ({ ...s, deviceId }));
      if (on) void open(deviceId);
    },
    [on, open, setSettings],
  );

  const setVolume = useCallback(
    (v: number) => {
      setSettings((s) => ({ ...s, micVolume: v }));
      mixerRef.current?.setMicVolume(v);
    },
    [setSettings],
  );

  const setEffect = useCallback(
    (v: number) => {
      setSettings((s) => ({ ...s, effect: v }));
      mixerRef.current?.setEffect(v);
    },
    [setSettings],
  );

  const setPreset = useCallback(
    (id: PresetId) => {
      setSettings((s) => ({ ...s, preset: id }));
      void mixerRef.current?.setPreset(id);
    },
    [setSettings],
  );

  const selectedLabel = devices.find((d) => d.deviceId === settings.deviceId)?.label ?? '';
  const bluetooth = looksLikeBluetooth(activeLabel || selectedLabel) || looksLikeBluetooth(outputLabel);

  return {
    supported: micSupported,
    on,
    busy,
    error,
    devices,
    latency,
    bluetooth,
    tip,
    toggle,
    setDevice,
    setVolume,
    setEffect,
    setPreset,
    clearError: useCallback(() => setError(null), []),
  };
}
