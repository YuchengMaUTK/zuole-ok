import { Icon } from './icons';
import { Slider } from './Slider';

interface Props {
  open: boolean;
  onClose: () => void;
  accompaniment: number;
  onAccompaniment: (v: number) => void;
  /** iOS 上网页调不了伴奏音量：给出提示，滑杆变灰 */
  volumeHint: string | null;
  micVolume: number;
  onMicVolume: (v: number) => void;
  effect: number;
  onEffect: (v: number) => void;
  presetName: string;
  onPresets: () => void;
}

/**
 * 调音面板：窄屏 / 平板 / iOS 上，伴奏、人声、音效三个滑杆收在这里（桌面宽屏还是放在控制条里）。
 * 手机竖屏从视频下方弹出，横屏 / 平板占侧栏，都不叠在播放器上。
 */
export function MixerPanel(p: Props) {
  return (
    <aside className={`mixer${p.open ? ' is-open' : ''}`} aria-label="调音" aria-hidden={!p.open} inert={!p.open}>
      <div className="side-head">
        <h2>调音</h2>
        <button className="icon-btn icon-btn-sm" onClick={p.onClose} title="收起调音" aria-label="收起调音">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="mixer-body">
        <div className={`mixer-row${p.volumeHint ? ' is-locked' : ''}`}>
          <Slider label="伴奏" value={p.accompaniment} max={100} step={1} onChange={p.onAccompaniment} disabled={!!p.volumeHint} />
          {p.volumeHint && (
            <span className="mixer-hint" data-testid="volume-hint">
              {p.volumeHint}
            </span>
          )}
        </div>
        <div className="mixer-row">
          <Slider label="人声" value={p.micVolume} max={1} step={0.01} onChange={p.onMicVolume} />
        </div>
        <div className="mixer-row">
          <Slider label="音效" value={p.effect} max={1} step={0.01} onChange={p.onEffect} />
        </div>
        <button type="button" className="link-btn mixer-preset" onClick={p.onPresets}>
          音效预设：{p.presetName}
        </button>
      </div>
    </aside>
  );
}
