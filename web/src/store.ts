import type { FavoriteItem, WatchRecord } from './types';

/**
 * 所有 localStorage 读写都收在这一层：
 * 最近观看、搜索历史、收藏、播放进度。
 * 浏览器禁用存储 / 隐私模式时读写都会抛异常，这里统一吞掉，页面照常能用。
 */
const KEY_RECENT = 'tvbox.web.recent';
const KEY_SEARCH = 'tvbox.web.searchHistory';
const KEY_FAVORITE = 'tvbox.web.favorites';
const KEY_PROGRESS = 'tvbox.web.progress';

const MAX_RECENT = 20;
const MAX_SEARCH = 20;
const MAX_FAVORITE = 200;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存储满了或被禁用：忽略，不影响播放
  }
}

/** 片名归一化：去掉空白、大小写差异，作为进度键的一半。 */
export function normalizeTitle(name: string): string {
  return name.replace(/[\s\u3000]+/g, '').toLowerCase();
}

function progressKey(name: string, ep: number): string {
  return normalizeTitle(name) + '#' + ep;
}

function readProgressMap(): Record<string, number> {
  const raw = readJson<Record<string, number>>(KEY_PROGRESS, {});
  return raw && typeof raw === 'object' ? raw : {};
}

/** 某一集上次看到第几秒（秒）。 */
export function readProgress(name: string, ep: number): number {
  const value = readProgressMap()[progressKey(name, ep)];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** 记进度；离结尾不到 30 秒算看完，直接清掉，下次从头播。 */
export function saveProgress(name: string, ep: number, seconds: number, duration: number): void {
  const map = readProgressMap();
  const key = progressKey(name, ep);
  const finished = duration > 0 && seconds >= duration - 30;
  if (finished || seconds < 10) {
    delete map[key];
  } else {
    map[key] = Math.floor(seconds);
  }
  writeJson(KEY_PROGRESS, map);
}

/** 最近观看。 */
export function readRecent(): WatchRecord[] {
  const list = readJson<WatchRecord[]>(KEY_RECENT, []);
  return Array.isArray(list) ? list.filter((item) => item && item.id && item.name) : [];
}

export function addRecent(record: WatchRecord): void {
  const list = readRecent().filter((item) => item.id !== record.id);
  writeJson(KEY_RECENT, [record, ...list].slice(0, MAX_RECENT));
}

/** 搜索历史：去重、最新的在前。 */
export function readSearchHistory(): string[] {
  const list = readJson<string[]>(KEY_SEARCH, []);
  return Array.isArray(list) ? list.filter((word) => typeof word === 'string' && word.trim() !== '') : [];
}

export function addSearchHistory(word: string): void {
  const trimmed = word.trim();
  if (!trimmed) return;
  const list = readSearchHistory().filter((item) => item !== trimmed);
  writeJson(KEY_SEARCH, [trimmed, ...list].slice(0, MAX_SEARCH));
}

/** 收藏。 */
export function readFavorites(): FavoriteItem[] {
  const list = readJson<FavoriteItem[]>(KEY_FAVORITE, []);
  return Array.isArray(list) ? list.filter((item) => item && item.id) : [];
}

export function isFavorite(id: string): boolean {
  return readFavorites().some((item) => item.id === id);
}

/** 已收藏就取消，否则加入；返回操作后的收藏状态。 */
export function toggleFavorite(item: FavoriteItem): boolean {
  const list = readFavorites();
  const exists = list.some((entry) => entry.id === item.id);
  const next = exists ? list.filter((entry) => entry.id !== item.id) : [item, ...list];
  writeJson(KEY_FAVORITE, next.slice(0, MAX_FAVORITE));
  return !exists;
}
