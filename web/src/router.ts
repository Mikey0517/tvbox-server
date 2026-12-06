import { useEffect, useState } from 'react';

/** 四个页面的路由。播放页要带线路/集，详情页要带 sid:vid。 */
export type Route =
  | { name: 'home' }
  | { name: 'search'; q: string }
  | { name: 'detail'; id: string }
  | { name: 'play'; id: string; line: number; ep: number };

function parseQuery(search: string): URLSearchParams {
  return new URLSearchParams(search);
}

export function parseHash(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || '/';
  const query = parseQuery(queryPart ?? '');
  if (path === '/' || path === '') return { name: 'home' };
  if (path === '/search') return { name: 'search', q: query.get('q') ?? '' };
  if (path.startsWith('/detail/')) {
    return { name: 'detail', id: decodeURIComponent(path.slice('/detail/'.length)) };
  }
  if (path.startsWith('/play/')) {
    const line = Number(query.get('line'));
    const ep = Number(query.get('ep'));
    return {
      name: 'play',
      id: decodeURIComponent(path.slice('/play/'.length)),
      line: Number.isFinite(line) && line >= 0 ? Math.floor(line) : 0,
      ep: Number.isFinite(ep) && ep >= 0 ? Math.floor(ep) : 0,
    };
  }
  return { name: 'home' };
}

export function hashOf(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'search':
      return route.q ? '#/search?q=' + encodeURIComponent(route.q) : '#/search';
    case 'detail':
      return '#/detail/' + encodeURIComponent(route.id);
    case 'play':
      return '#/play/' + encodeURIComponent(route.id) + '?line=' + route.line + '&ep=' + route.ep;
    default:
      return '#/';
  }
}

export function detailHash(id: string): string {
  return hashOf({ name: 'detail', id });
}

export function playHash(id: string, line: number, ep: number): string {
  return hashOf({ name: 'play', id, line, ep });
}

export function searchHash(keyword: string): string {
  return hashOf({ name: 'search', q: keyword });
}

type Listener = (route: Route) => void;

const listeners = new Set<Listener>();
/** 应用内返回栈：只记我们自己跳过的页面，浏览器前进/后退也能对上。 */
const backStack: string[] = [];
let current: Route = parseHash(window.location.hash);
/** 我们自己改 hash 时记下目标，避免把这次跳转也推进返回栈。 */
let selfTarget: string | null = null;

function emit(): void {
  for (const listener of listeners) listener(current);
}

function syncFromLocation(): void {
  const nextHash = window.location.hash || '#/';
  const next = parseHash(nextHash);
  if (selfTarget !== null && nextHash === selfTarget) {
    selfTarget = null;
    current = next;
    emit();
    return;
  }
  // 浏览器前进/后退：回到栈顶就把栈顶弹掉，否则当成新的一页压栈。
  if (backStack.length > 0 && backStack[backStack.length - 1] === nextHash) {
    backStack.pop();
  } else {
    backStack.push(hashOf(current));
    if (backStack.length > 40) backStack.shift();
  }
  current = next;
  emit();
}

window.addEventListener('hashchange', syncFromLocation);

/** 打开某个页面（压栈）。 */
export function navigate(hash: string): void {
  if (hash === hashOf(current)) return;
  backStack.push(hashOf(current));
  if (backStack.length > 40) backStack.shift();
  selfTarget = hash;
  window.location.hash = hash;
  // hashchange 是异步的，这里先同步切一次，页面不会闪一下旧内容。
  current = parseHash(hash);
  emit();
}

/**
 * 返回上一页。
 * 有栈就走浏览器的 history.back()：页面内的「返回」和浏览器返回键走同一条历史，
 * 不会出现「退一步后浏览器返回又回到刚退出的页面」。
 * 栈空（直接打开播放页/详情页）就用 fallback 替换当前历史，避免死循环。
 */
export function goBack(fallback: string): void {
  const previous = backStack[backStack.length - 1];
  if (previous) {
    window.history.back();
    return;
  }
  const target = parseHash(fallback);
  selfTarget = null;
  window.history.replaceState(null, '', fallback);
  current = target;
  emit();
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(current);
  useEffect(() => {
    const listener: Listener = (next) => setRoute(next);
    listeners.add(listener);
    // 订阅时补一次：路由可能在组件挂载前就变了
    setRoute(current);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return route;
}
