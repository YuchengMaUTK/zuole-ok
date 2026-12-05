import type { MixerSettings } from '../core/settings';
import { PRESETS, PRESET_ORDER } from '../core/presets';
import { Icon } from './icons';
import type { MicState } from './useMic';

interface Props {
  open: boolean;
  onClose: () => void;
  mic: MicState;
  settings: MixerSettings;
}

/** 设置抽屉：占用视频右侧的侧栏位置（不叠在播放器上）。 */
export function SettingsDrawer({ open, onClose, mic, settings }: Props) {
  return (
    <aside className={`drawer${open ? ' is-open' : ''}`} aria-label="设置" aria-hidden={!open} inert={!open}>
      <div className="side-head">
        <h2>设置</h2>
        <button className="icon-btn icon-btn-sm" onClick={onClose} title="关闭" aria-label="关闭设置">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="drawer-body">
        <div className="drawer-field" role="radiogroup" aria-label="音效预设">
          <span className="drawer-label">音效</span>
          <div className="preset-grid">
            {PRESET_ORDER.map((id) => {
              const p = PRESETS[id];
              const on = settings.preset === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`preset${on ? ' is-on' : ''}`}
                  onClick={() => mic.setPreset(id)}
                >
                  <span className="preset-name">{p.name}</span>
                  <span className="preset-hint">{p.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
        <label className="drawer-field">
          <span className="drawer-label">麦克风</span>
          <select value={settings.deviceId} onChange={(e) => mic.setDevice(e.target.value)} disabled={mic.busy || !mic.supported}>
            <option value="">系统默认</option>
            {mic.devices
              .filter((d) => d.deviceId !== 'default')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            {settings.deviceId && !mic.devices.some((d) => d.deviceId === settings.deviceId) && (
              <option value={settings.deviceId}>上次使用的麦克风</option>
            )}
          </select>
        </label>
        <div className="drawer-row">
          <span className="drawer-label">监听延迟</span>
          <span className="drawer-value">{mic.latency ?? '—'}</span>
        </div>
        <p className="drawer-tip">{mic.bluetooth ? '正在用蓝牙设备，建议换有线耳机唱' : '建议戴有线耳机唱'}</p>
        <p className="drawer-tip">手持麦或 USB 麦比耳机线控麦效果好</p>
      </div>
    </aside>
  );
}
