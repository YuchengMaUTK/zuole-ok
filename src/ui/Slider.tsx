/** 控制条 / 调音面板里的滑杆：标签 + range。标签可点时（“音效” → 打开设置里的预设）标签是个按钮。 */
export function Slider({
  label,
  value,
  max,
  step,
  onChange,
  onLabelClick,
  labelTitle,
  disabled,
  className = '',
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /** 点标签做别的事（“音效”标签 → 打开设置里的预设） */
  onLabelClick?: () => void;
  labelTitle?: string;
  disabled?: boolean;
  className?: string;
}) {
  const pct = Math.round((value / max) * 100);
  // 标签可点时不用 <label> 包，免得 label 关联到按钮上
  const Wrap = onLabelClick ? 'div' : 'label';
  return (
    <Wrap className={`ktv-slider ${className}`.trim()} title={onLabelClick ? undefined : `${label} ${pct}`}>
      {onLabelClick ? (
        <button
          type="button"
          className="ktv-slider-label ktv-slider-label-btn"
          title={labelTitle}
          onClick={(e) => {
            e.preventDefault();
            onLabelClick();
          }}
        >
          {label}
        </button>
      ) : (
        <span className="ktv-slider-label">{label}</span>
      )}
      <input
        type="range"
        min={0}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        disabled={disabled}
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Wrap>
  );
}
