import { useCallback, useEffect, useRef, useState } from 'react';
import { createBrowserMixer, type MicMixer } from '../core/mixer';
import { defaultOutputLabel, listAudioInputs, looksLikeBluetooth, micErrorMessage, type AudioDeviceInfo } from '../core/devices';
import type { MixerSettings } from '../core/settings';
import type { Dispatch, SetStateAction } from 'react';

const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined';

interface Props {
  settings: MixerSettings;
  setSettings: Dispatch<SetStateAction<MixerSettings>>;
  /** 伴奏（YouTube 播放器）音量 0..100 */
  onAccompanimentVolume: (v: number) => void;
}

export function MicPanel({ settings, setSettings, onAccompanimentVolume }: Props) {
  const mixerRef = useRef<MicMixer | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [latency, setLatency] = useState<number | null>(null);
  const [activeLabel, setActiveLabel] = useState('');
  const [outputLabel, setOutputLabel] = useState('');
  const [askTip, setAskTip] = useState(false);
  /** 每次打开/关闭递增，用来丢弃已被取消的打开请求 */
  const attemptRef = useRef(0);

  if (!mixerRef.current && supported) {
    mixerRef.current = createBrowserMixer({ micVolume: settings.micVolume, reverb: settings.reverb });
    // 仅开发模式：方便在控制台检查 __ktvMixer.activeTrack（切歌后应仍是同一个 live track）
    if (import.meta.env.DEV) (window as unknown as { __ktvMixer?: MicMixer }).__ktvMixer = mixerRef.current;
  }

  const refreshDevices = useCallback(async () => {
    if (!supported) return;
    try {
      setDevices(await listAudioInputs(navigator.mediaDevices));
      setOutputLabel(await defaultOutputLabel(navigator.mediaDevices));
    } catch {
      // 忽略
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
    if (!supported) return;
    navigator.mediaDevices.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);

  // 离开演唱页：拆除链路并停止 track
  useEffect(() => {
    const mixer = mixerRef.current;
    return () => {
      void mixer?.stop();
    };
  }, []);

  // 定期刷新延迟估算
  useEffect(() => {
    if (!on) {
      setLatency(null);
      return;
    }
    const update = () => setLatency(mixerRef.current?.latencyMs() ?? null);
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [on]);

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
        if (attempt !== attemptRef.current) return; // 等待授权期间被取消，close() 已排队拆除
        setOn(true);
        setActiveLabel(mixer.activeTrack?.label ?? '');
        await refreshDevices(); // 授权后才能拿到设备名
      } catch (err) {
        if (attempt !== attemptRef.current) return;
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

  const toggleMic = () => {
    if (on || busy) return void close(); // 等待授权时再按一次 = 取消
    if (!settings.headphoneTipShown) {
      setAskTip(true);
      return;
    }
    void open(settings.deviceId);
  };

  const confirmTip = () => {
    setAskTip(false);
    setSettings((s) => ({ ...s, headphoneTipShown: true }));
    void open(settings.deviceId);
  };

  const onDevice = (deviceId: string) => {
    setSettings((s) => ({ ...s, deviceId }));
    if (on) void open(deviceId);
  };

  const onVolume = (v: number) => {
    setSettings((s) => ({ ...s, micVolume: v }));
    mixerRef.current?.setMicVolume(v);
  };

  const onReverb = (v: number) => {
    setSettings((s) => ({ ...s, reverb: v }));
    mixerRef.current?.setReverb(v);
  };

  const selectedLabel = devices.find((d) => d.deviceId === settings.deviceId)?.label ?? '';
  const bluetooth = looksLikeBluetooth(activeLabel || selectedLabel) || looksLikeBluetooth(outputLabel);

  if (!supported) {
    return <div className="mic-panel notice">当前浏览器不支持麦克风混音（需要 Web Audio 和 getUserMedia）。</div>;
  }

  return (
    <div className="mic-panel">
      <div className="controls-row">
        <button className={`btn ${on ? 'btn-on' : ''}`} onClick={toggleMic} aria-pressed={on}>
          {busy ? '等待麦克风…（点此取消）' : on ? '🎤 麦克风：开' : '🎤 麦克风：关'}
        </button>

        <label className="field">
          <span>伴奏音量</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={settings.accompanimentVolume}
            onChange={(e) => onAccompanimentVolume(Number(e.target.value))}
          />
          <output>{settings.accompanimentVolume}</output>
        </label>

        <label className="field">
          <span>麦克风音量</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.micVolume}
            onChange={(e) => onVolume(Number(e.target.value))}
          />
          <output>{Math.round(settings.micVolume * 100)}</output>
        </label>

        <label className="field">
          <span>混响</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.reverb}
            onChange={(e) => onReverb(Number(e.target.value))}
          />
          <output>{Math.round(settings.reverb * 100)}</output>
        </label>

        <label className="field">
          <span>设备</span>
          <select value={settings.deviceId} onChange={(e) => onDevice(e.target.value)} disabled={busy}>
            <option value="">系统默认麦克风</option>
            {devices
              .filter((d) => d.deviceId !== 'default')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            {settings.deviceId && !devices.some((d) => d.deviceId === settings.deviceId) && (
              <option value={settings.deviceId}>上次使用的设备</option>
            )}
          </select>
        </label>

        <div className="latency" title="估算值 = baseLatency + outputLatency，不含蓝牙、电视等设备自身的延迟">
          延迟约 {latency === null ? '—' : `${latency} ms`}
        </div>
      </div>

      <p className="latency-note">
        延迟说明：上面是浏览器估算的监听延迟（baseLatency + outputLatency）。声音从 HDMI
        送到电视时，电视自身的音频处理通常还会额外增加几十毫秒延迟，建议打开电视的“游戏模式”，或者直接用 Mac
        插有线耳机监听。
      </p>

      {askTip && (
        <div className="notice notice-warn">
          建议戴耳机，外放容易产生啸叫和回声。
          <button className="btn btn-small btn-primary" onClick={confirmTip}>
            知道了，打开麦克风
          </button>
          <button className="btn btn-small" onClick={() => setAskTip(false)}>
            取消
          </button>
        </div>
      )}
      {busy && <div className="notice">正在打开麦克风。如果浏览器弹出权限提示，请选择“允许”。</div>}
      {bluetooth && <div className="notice notice-warn">检测到蓝牙设备，监听延迟会比较高，建议用有线耳机或有线麦克风。</div>}
      {error && <div className="notice notice-error">{error}</div>}
    </div>
  );
}
