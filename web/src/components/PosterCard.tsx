import { useState } from 'react';
import { cleanPic } from '../api';
import type { VodItem } from '../types';

export interface PosterCardProps {
  item: VodItem;
  onClick: () => void;
  /** 最近观看用的绿色条文案（「上次看到 第03集」）。 */
  progressLabel?: string;
}

/**
 * 从 remarks 里取评分：只有纯数字或带「评分/豆瓣」字样的才算，
 * 免得把「更新至12集」当成评分。
 */
function ratingOf(remarks: string): string | null {
  const text = remarks.trim();
  if (!text) return null;
  const numeric = /^\d{1,2}(\.\d)?$/.exec(text);
  const labelled = /(?:评分|豆瓣)\s*[:：]?\s*(\d{1,2}(?:\.\d)?)/.exec(text);
  const raw = numeric?.[0] ?? labelled?.[1];
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 10) return null;
  return value.toFixed(1);
}

/** 海报卡：2:3 封面 + 左上站点角标 + 右上分类角标 + 底部渐变片名。 */
export function PosterCard({ item, onClick, progressLabel }: PosterCardProps): JSX.Element {
  const [imageFailed, setImageFailed] = useState(false);
  const pic = cleanPic(item.pic);
  // 有「上次看到第几集」时不再显示评分，和 App 一致
  const rating = progressLabel ? null : ratingOf(item.remarks);

  return (
    <button type="button" className="poster-card" onClick={onClick} title={item.name}>
      <span className="poster-placeholder" aria-hidden="true">
        {item.name.slice(0, 1)}
      </span>
      {pic && !imageFailed ? (
        <img
          className="poster-image"
          src={pic}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      ) : null}
      {item.src ? <span className="poster-badge poster-badge-site">{item.src}</span> : null}
      {item.typeName ? (
        <span className="poster-badge poster-badge-type">{item.typeName.slice(0, 4)}</span>
      ) : null}
      <span className="poster-bottom">
        {progressLabel ? <span className="poster-bar poster-bar-progress">{progressLabel}</span> : null}
        {rating ? <span className="poster-bar poster-bar-rating">评分：{rating}</span> : null}
        <span className="poster-title">{item.name}</span>
      </span>
    </button>
  );
}
