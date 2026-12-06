import type {
  Category,
  Episode,
  FilterGroup,
  ListQuery,
  ListResult,
  PlayLine,
  VodDetail,
  VodItem,
} from './types';

/** 接口一律走同源相对路径：后端把站点挂在 /m/ 下，/api 也在同一个域里。 */
const API_BASE = '/api';

/** 接口错误（带 HTTP 状态码，页面据此决定降级文案）。 */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** 播放地址解析失败（线路挂了 / token 过期 / 接口还没部署）。 */
export class PlayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlayUnavailableError';
  }
}

/** 原始 CMS 字段。 */
interface RawItem {
  vod_id?: string;
  vod_name?: string;
  vod_pic?: string;
  vod_remarks?: string;
  vod_year?: string;
  vod_area?: string;
  type_name?: string;
  vod_src?: string;
  vod_content?: string;
  vod_actor?: string;
  vod_play_from?: string;
  vod_play_url?: string;
}

interface RawList {
  code?: number;
  class?: { type_id?: string; type_name?: string }[];
  list?: RawItem[];
  page?: number;
  pagecount?: number;
  total?: number;
}

interface RawDetail {
  list?: RawItem[];
}

interface RawFilters {
  filters?: {
    key?: string;
    name?: string;
    values?: { name?: string; value?: string }[];
  }[];
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, '网络连接失败');
  }
  if (!response.ok) throw new ApiError(response.status, '接口返回 ' + response.status);
  return (await response.json()) as T;
}

function splitId(id: string): { sid: string; vid: string } {
  const index = id.indexOf(':');
  if (index <= 0) return { sid: '', vid: id };
  return { sid: id.slice(0, index), vid: id.slice(index + 1) };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function toItem(raw: RawItem): VodItem {
  const id = text(raw.vod_id);
  const { sid, vid } = splitId(id);
  return {
    id,
    sid,
    vid,
    name: text(raw.vod_name),
    pic: text(raw.vod_pic),
    remarks: text(raw.vod_remarks),
    year: text(raw.vod_year),
    area: text(raw.vod_area),
    typeName: text(raw.type_name),
    src: text(raw.vod_src),
  };
}

/** vod_play_url 一集形如「第01集$https://…」，地址里本身也可能带 $，所以只切第一个。 */
function parseEpisode(raw: string): Episode {
  const index = raw.indexOf('$');
  if (index < 0) return { name: raw.trim(), url: '' };
  return { name: raw.slice(0, index).trim(), url: raw.slice(index + 1).trim() };
}

function parseLines(from: string, urls: string): PlayLine[] {
  const names = from ? from.split('$$$') : [];
  const blocks = urls ? urls.split('$$$') : [];
  const lines: PlayLine[] = [];
  blocks.forEach((block, index) => {
    const episodes = block
      .split('#')
      .map((entry) => parseEpisode(entry))
      .filter((episode) => episode.url !== '');
    if (episodes.length === 0) return;
    const name = names[index]?.trim() || '线路' + (index + 1);
    lines.push({ name, episodes });
  });
  return lines;
}

/** 列表 / 首页。t 为空表示首页混排。 */
export async function fetchList(query: ListQuery, signal?: AbortSignal): Promise<ListResult> {
  const params = new URLSearchParams();
  params.set('ac', 'videolist');
  params.set('pg', String(query.page ?? 1));
  params.set('t', query.t ?? '');
  params.set('year', query.year ?? '');
  params.set('area', query.area ?? '');
  params.set('by', query.by ?? '');
  const raw = await getJson<RawList>(API_BASE + '/cms?' + params.toString(), signal);
  const categories: Category[] = (raw.class ?? [])
    .map((item) => ({ id: text(item.type_id), name: text(item.type_name) }))
    .filter((item) => item.id !== '');
  return {
    items: (raw.list ?? []).map(toItem).filter((item) => item.id !== '' && item.name !== ''),
    categories,
    page: Number(raw.page) || 1,
    pagecount: Math.max(1, Number(raw.pagecount) || 1),
    total: Number(raw.total) || 0,
  };
}

/** 搜索：ac=detail&wd=。 */
export async function fetchSearch(keyword: string, signal?: AbortSignal): Promise<VodItem[]> {
  const params = new URLSearchParams({ ac: 'detail', wd: keyword });
  const raw = await getJson<RawDetail>(API_BASE + '/cms?' + params.toString(), signal);
  return (raw.list ?? []).map(toItem).filter((item) => item.id !== '' && item.name !== '');
}

/** 详情：ac=detail&ids=<sid:vid>。 */
export async function fetchDetail(id: string, signal?: AbortSignal): Promise<VodDetail | null> {
  const params = new URLSearchParams({ ac: 'detail', ids: id });
  const raw = await getJson<RawDetail>(API_BASE + '/cms?' + params.toString(), signal);
  const first = (raw.list ?? [])[0];
  if (first) {
    const item = toItem(first);
    return {
      ...item,
      content: text(first.vod_content),
      actors: text(first.vod_actor),
      lines: parseLines(text(first.vod_play_from), text(first.vod_play_url)),
    };
  }
  // 兜底：后端把 ids 解析成空列表时，用关键词再找一次同名条目。
  const byName = await fetchSearch(id.split(':').pop() ?? id, signal);
  const hit = byName.find((entry) => entry.id === id) ?? byName[0];
  if (!hit) return null;
  return { ...hit, content: '', actors: '', lines: [] };
}

/** 热搜词。接口挂了就返回空列表，搜索页不显示热搜块。 */
export async function fetchHotWords(signal?: AbortSignal): Promise<string[]> {
  try {
    const raw = await getJson<{ words?: string[] }>(API_BASE + '/cms/hot', signal);
    return (raw.words ?? []).map((word) => word.trim()).filter((word) => word !== '');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return [];
  }
}

/** 片名清单（拼音首字母补全用）。 */
export async function fetchNames(signal?: AbortSignal): Promise<string[]> {
  try {
    const raw = await getJson<{ names?: string[] }>(API_BASE + '/cms/names?n=3000', signal);
    return (raw.names ?? []).map((name) => name.trim()).filter((name) => name !== '');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return [];
  }
}

/** 筛选维度。接口还没部署（404）时返回空数组：分类条不画漏斗，也不铺筛选行。 */
export async function fetchFilters(t: string, signal?: AbortSignal): Promise<FilterGroup[]> {
  try {
    const raw = await getJson<RawFilters>(
      API_BASE + '/cms/filters?t=' + encodeURIComponent(t),
      signal,
    );
    return (raw.filters ?? [])
      .map((group) => ({
        key: text(group.key),
        name: text(group.name),
        values: (group.values ?? []).map((value) => ({
          name: text(value.name),
          value: text(value.value),
        })),
      }))
      .filter((group) => group.key !== '' && group.values.length > 0);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return [];
  }
}

/** 无填充的 base64url：地址可能含中文，先按 UTF-8 取字节再编码。 */
function base64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 把 vod_play_url 里的原始地址换成服务端代理的可播地址。
 * 源站基本都要 UA/Referer，浏览器加不了头，所以必须走 /api/play/resolve。
 */
export async function resolvePlayUrl(source: string, signal?: AbortSignal): Promise<string> {
  if (!source) throw new PlayUnavailableError('该集没有播放地址');
  let response: Response;
  try {
    response = await fetch(API_BASE + '/play/resolve?u=' + base64Url(source), { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new PlayUnavailableError('网络连接失败');
  }
  if (!response.ok) throw new PlayUnavailableError('解析接口返回 ' + response.status);
  const body = (await response.json()) as { url?: string };
  if (!body.url) throw new PlayUnavailableError('解析接口没有返回播放地址');
  return body.url;
}

/** 海报地址可能带「@Referer=…」这类尾巴，浏览器用不了，直接去掉。 */
export function cleanPic(pic: string): string {
  if (!pic) return '';
  const at = pic.indexOf('@');
  return (at > 0 ? pic.slice(0, at) : pic).trim();
}
