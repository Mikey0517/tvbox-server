import type { ReactNode } from 'react';

/** 海报网格：TV/桌面一行 6 个，窄屏（<900px）3 个，间距 12。 */
export function PosterGrid({ children }: { children: ReactNode }): JSX.Element {
  return <div className="poster-grid">{children}</div>;
}
