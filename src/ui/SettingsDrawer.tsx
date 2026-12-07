import type { MixerSettings } from '../core/settings';
import { PRESETS, PRESET_ORDER } from '../core/presets';
import { Icon } from './icons';
import type { MicState } from './useMic';
import { OFFSET_STEP, roleLabel, type Role } from '../core/pairs';

interface Props {
  open: boolean;
  onClose: () => void;
  mic: MicState;
  settings: MixerSettings;
  /** 正在唱的这首配过对时：当前版本和时间差 */
  version?: { role: Role; offset: number } | null;
  onNudge?: (delta: number) => void;
  onSwap?: () => void;
  onUnpair?: () => void;
}

/** 时间差的说法：原唱 = 伴奏 + offset，offset > 0 表示原唱前奏更长 */
function offsetText(offset: number): string {
  if (Math.abs(offset) < 0.05) return '未调整';
  const sec = `${Math.abs(offset).toFixed(1).replace(/\.0$/, '')} 秒`;
  return offset > 0 ? `原唱晚 ${sec}` : `原唱早 ${sec}`;
}

/** 设置抽屉：占用视频右侧的侧栏位置（不叠在播放器上）。 */
export function SettingsDrawer({ open, onClose, mic, settings, version, onNudge, onSwap, onUnpair }: Props) {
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
        {version && (
          <div className="drawer-field" data-testid="align">
            <span className="drawer-label">原唱 / 伴奏对齐</span>
            <div className="align-row">
              <button type="button" className="align-btn" onClick={() => onNudge?.(-OFFSET_STEP)} title="切到原唱时往前一点" aria-label={`原唱提前 ${OFFSET_STEP} 秒`}>
                −{OFFSET_STEP} 秒
              </button>
              <span className="align-value" data-testid="align-value">
                {offsetText(version.offset)}
              </span>
              <button type="button" className="align-btn" onClick={() => onNudge?.(OFFSET_STEP)} title="切到原唱时往后一点" aria-label={`原唱推后 ${OFFSET_STEP} 秒`}>
                +{OFFSET_STEP} 秒
              </button>
            </div>
            <p className="drawer-tip">切换后歌词对不上就调这里，会记住</p>
            <p className="drawer-tip">两个版本的伴奏音量各自记住</p>
            <div className="align-row align-row-links">
              <button type="button" className="link-btn" onClick={onSwap}>
                现在是{roleLabel(version.role)}，认反了？互换
              </button>
              <button type="button" className="link-btn" onClick={onUnpair}>
                取消配对
              </button>
            </div>
          </div>
        )}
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
        <a
          className="drawer-privacy"
          href={`${import.meta.env.BASE_URL}privacy.html`}
          target="_blank"
          rel="noopener noreferrer"
        >
          隐私说明
        </a>
      </div>
    </aside>
  );
}
