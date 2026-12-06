/**
 * 方向键在可聚焦元素之间移动焦点（遥控器式导航）。
 * 触屏和键盘都能用：Tab 照常可用，方向键额外做一次空间跳转。
 * 输入框里、播放页里不接管（播放页的 ←/→ 是快退快进）。
 */
let enabled = true;

export function setSpatialNavEnabled(value: boolean): void {
  enabled = value;
}

function focusables(): HTMLElement[] {
  const nodes = document.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]');
  const list: HTMLElement[] = [];
  for (const node of Array.from(nodes)) {
    if (node.hasAttribute('disabled')) continue;
    if (node.getAttribute('aria-hidden') === 'true') continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    list.push(node);
  }
  return list;
}

function centerOf(rect: DOMRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function findTarget(from: HTMLElement, direction: 'left' | 'right' | 'up' | 'down'): HTMLElement | null {
  const origin = centerOf(from.getBoundingClientRect());
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of focusables()) {
    if (candidate === from) continue;
    const rect = candidate.getBoundingClientRect();
    const point = centerOf(rect);
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const forward =
      direction === 'left' ? dx < -4 : direction === 'right' ? dx > 4 : direction === 'up' ? dy < -4 : dy > 4;
    if (!forward) continue;
    // 主方向距离 + 垂直方向距离打折：同一条线上的优先
    const primary = direction === 'left' || direction === 'right' ? Math.abs(dx) : Math.abs(dy);
    const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function onKeyDown(event: KeyboardEvent): void {
  if (!enabled || event.defaultPrevented) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const direction =
    event.key === 'ArrowLeft'
      ? 'left'
      : event.key === 'ArrowRight'
        ? 'right'
        : event.key === 'ArrowUp'
          ? 'up'
          : event.key === 'ArrowDown'
            ? 'down'
            : null;
  if (!direction) return;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || isTypingTarget(active)) return;
  if (active === document.body) return;
  const target = findTarget(active, direction);
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

let installed = false;

export function installSpatialNav(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', onKeyDown);
}
