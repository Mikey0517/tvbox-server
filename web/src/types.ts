/** 一条影片列表项（对应 CMS 的 vod_* 字段）。 */
export interface VodItem {
  /** 全局唯一标识：`sid:vid`，也是详情/播放路由里用的 id。 */
  id: string;
  /** 源站 key（例如 ffzy），详情接口要用它拼 ids。 */
  sid: string;
  /** 源站内的影片 id。 */
  vid: string;
  name: string;
  pic: string;
  remarks: string;
  year: string;
  area: string;
  /** 分类名（海报右上角角标）。 */
  typeName: string;
  /** 这条数据来自哪个源站（海报左上角角标）。 */
  src: string;
}

/** 分类（CMS class 数组）。 */
export interface Category {
  id: string;
  name: string;
}

/** 筛选维度里的一个取值。 */
export interface FilterValue {
  name: string;
  value: string;
}

/** 一个筛选维度（年代 / 地区 / 排序）。 */
export interface FilterGroup {
  key: string;
  name: string;
  values: FilterValue[];
}

/** 一集。 */
export interface Episode {
  name: string;
  url: string;
}

/** 一条线路。 */
export interface PlayLine {
  name: string;
  episodes: Episode[];
}

/** 详情。 */
export interface VodDetail extends VodItem {
  content: string;
  actors: string;
  lines: PlayLine[];
}

/** 列表接口的返回。 */
export interface ListResult {
  items: VodItem[];
  categories: Category[];
  page: number;
  pagecount: number;
  total: number;
}

/** 最近观看（localStorage）。 */
export interface WatchRecord {
  id: string;
  name: string;
  pic: string;
  src: string;
  /** 上次看到的线路下标。 */
  line: number;
  /** 上次看到的集下标。 */
  ep: number;
  /** 集名，例如「第03集」。 */
  epName: string;
  at: number;
}

/** 收藏（localStorage）。 */
export interface FavoriteItem {
  id: string;
  name: string;
  pic: string;
  typeName: string;
  remarks: string;
  at: number;
}

/** 当前列表的筛选条件。 */
export interface ListQuery {
  t?: string;
  page?: number;
  year?: string;
  area?: string;
  by?: string;
}
