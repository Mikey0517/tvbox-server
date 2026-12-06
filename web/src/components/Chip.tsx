import type { ReactNode } from 'react';

export interface ChipProps {
  label: ReactNode;
  onClick: () => void;
  selected?: boolean;
  /** 右上角的小图标（分类条上的漏斗）。 */
  icon?: ReactNode;
  /** 圆角覆盖：分类条 24，筛选/普通 chip 10，小 chip 6。 */
  radius?: number;
  size?: 'sm' | 'md';
  title?: string;
  disabled?: boolean;
}

/** 胶囊 chip：所有可点的小按钮都用它，保证焦点样式一致。 */
export function Chip({
  label,
  onClick,
  selected = false,
  icon,
  radius,
  size = 'sm',
  title,
  disabled = false,
}: ChipProps): JSX.Element {
  const classes = ['chip', size === 'md' ? 'chip-md' : 'chip-sm'];
  if (selected) classes.push('is-selected');
  return (
    <button
      type="button"
      className={classes.join(' ')}
      style={radius === undefined ? undefined : { borderRadius: radius + 'px' }}
      onClick={onClick}
      title={title}
      aria-pressed={selected}
      disabled={disabled}
    >
      <span className="chip-label">{label}</span>
      {icon ? (
        <span className="chip-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
    </button>
  );
}

/** 分类条上的漏斗图标：有筛选维度的分类才画。 */
export function FunnelIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 3.2h12L9.4 8.6v4.2L6.6 14V8.6L2 3.2Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
