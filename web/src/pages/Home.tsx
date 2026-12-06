import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchFilters, fetchList } from '../api';
import { Chip, FunnelIcon } from '../components/Chip';
import { Clock } from '../components/Clock';
import { PosterCard } from '../components/PosterCard';
import { detailHash, navigate, playHash } from '../router';
import { readRecent } from '../store';
import type { Category, FilterGroup, ListQuery, VodItem, WatchRecord } from '../types';

/** 首页（不选分类）用空 type_id 请求混排内容。 */
const HOME_ID = '';

function sameCategories(a: Category[], b: Category[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => item.id === b[index].id && item.name === b[index].name);
}

/** 最近观看记录转成海报卡需要的形状。 */
function recentToItem(record: WatchRecord): VodItem {
  return {
    id: record.id,
    sid: record.id.split(':')[0] ?? '',
    vid: record.id.split(':')[1] ?? '',
    name: record.name,
    pic: record.pic,
    remarks: '',
    year: '',
    area: '',
    typeName: '',
    src: record.src,
  };
}

/** 骨架屏：和真实网格同尺寸，加载时不会跳。 */
function SkeletonGrid(): JSX.Element {
  return (
    <div className="poster-grid" aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => (
        <div className="poster-skeleton" key={index} />
      ))}
    </div>
  );
}

export function Home(): JSX.Element {
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState<string>(HOME_ID);
  const [filterMap, setFilterMap] = useState<Record<string, FilterGroup[]>>({});
  const [active, setActive] = useState<{ category: string; values: Record<string, string> }>({
    category: HOME_ID,
    values: {},
  });
  const [items, setItems] = useState<VodItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [recent] = useState<WatchRecord[]>(() => readRecent().slice(0, 8));

  const tokenRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const filtersLoadedRef = useRef(false);
  const listStateRef = useRef({ page, pageCount, loading, loadingMore });
  listStateRef.current = { page, pageCount, loading, loadingMore };

  const activeValues = active.category === categoryId ? active.values : {};
  const year = activeValues.year ?? '';
  const area = activeValues.area ?? '';
  const by = activeValues.by ?? '';
  const currentFilters = filterMap[categoryId] ?? [];

  const reload = useCallback(() => {
    const token = ++tokenRef.current;
    setLoading(true);
    setError('');
    const query: ListQuery = { t: categoryId, page: 1, year, area, by };
    fetchList(query)
      .then((result) => {
        if (token !== tokenRef.current) return;
        setItems(result.items);
        setPage(result.page);
        setPageCount(result.pagecount);
        setLoading(false);
        if (result.categories.length > 0) {
          setCategories((previous) =>
            sameCategories(previous, result.categories) ? previous : result.categories,
          );
        }
      })
      .catch(() => {
        if (token !== tokenRef.current) return;
        setError('内容加载失败，请稍后再试');
        setLoading(false);
      });
  }, [categoryId, year, area, by]);

  useEffect(() => {
    reload();
  }, [reload]);

  // 分类一回来就把各分类的筛选维度取一遍（接口 404 时全是空数组：不画漏斗、不铺筛选行）
  useEffect(() => {
    if (filtersLoadedRef.current || categories.length === 0) return;
    filtersLoadedRef.current = true;
    let cancelled = false;
    void (async () => {
      const result: Record<string, FilterGroup[]> = {};
      for (let index = 0; index < categories.length; index += 4) {
        const chunk = categories.slice(index, index + 4);
        const groups = await Promise.all(chunk.map((category) => fetchFilters(category.id)));
        chunk.forEach((category, offset) => {
          result[category.id] = groups[offset];
        });
      }
      if (!cancelled) setFilterMap(result);
    })();
    return () => {
      cancelled = true;
    };
  }, [categories]);

  // 滚动到底部自动加载下一页
  const loadMore = useCallback(() => {
    const state = listStateRef.current;
    if (state.loading || state.loadingMore || state.page >= state.pageCount) return;
    const token = tokenRef.current;
    setLoadingMore(true);
    fetchList({ t: categoryId, page: state.page + 1, year, area, by })
      .then((result) => {
        if (token !== tokenRef.current) return;
        setItems((previous) => [...previous, ...result.items]);
        setPage(result.page);
        setPageCount(result.pagecount);
      })
      .catch(() => {
        // 下一页失败就保持当前内容，继续滚动会再试
      })
      .finally(() => {
        if (token === tokenRef.current) setLoadingMore(false);
      });
  }, [categoryId, year, area, by]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore]);

  const selectCategory = useCallback((id: string) => {
    setCategoryId(id);
    setActive({ category: id, values: {} });
  }, []);

  const setFilter = useCallback(
    (key: string, value: string) => {
      setActive((previous) => {
        const values = previous.category === categoryId ? { ...previous.values } : {};
        if (value) values[key] = value;
        else delete values[key];
        return { category: categoryId, values };
      });
    },
    [categoryId],
  );

  const filterRows = useMemo(
    () =>
      currentFilters.map((group) => ({
        group,
        values: group.values.filter((value) => !value.name.startsWith('全部')),
      })),
    [currentFilters],
  );

  return (
    <div className="page">
      <header className="page-header">
        <h1 className="brand">Mikey的资源库</h1>
        <Clock />
      </header>

      <nav className="cat-bar" aria-label="分类">
        <Chip
          label="首页"
          selected={categoryId === HOME_ID}
          onClick={() => selectCategory(HOME_ID)}
          radius={24}
        />
        {categories.map((category) => (
          <Chip
            key={category.id}
            label={category.name}
            selected={categoryId === category.id}
            onClick={() => selectCategory(category.id)}
            radius={24}
            icon={(filterMap[category.id]?.length ?? 0) > 0 ? <FunnelIcon /> : undefined}
          />
        ))}
      </nav>

      {categoryId !== HOME_ID && filterRows.length > 0 ? (
        <div className="filter-rows">
          {filterRows.map(({ group, values }) => (
            <div className="filter-row" key={group.key}>
              <Chip
                label={'全部' + group.name}
                selected={!activeValues[group.key]}
                onClick={() => setFilter(group.key, '')}
                radius={18}
              />
              {values.map((value) => (
                <Chip
                  key={group.key + ':' + value.value}
                  label={value.name}
                  selected={activeValues[group.key] === value.value}
                  onClick={() => setFilter(group.key, value.value)}
                  radius={18}
                />
              ))}
            </div>
          ))}
        </div>
      ) : null}

      <div className="page-scroll">
        {categoryId === HOME_ID && recent.length > 0 ? (
          <section className="section">
            <h2 className="section-label">最近观看</h2>
            <div className="recent-row">
              {recent.map((record) => (
                <PosterCard
                  key={record.id}
                  item={recentToItem(record)}
                  progressLabel={'上次看到 ' + (record.epName || '第' + (record.ep + 1) + '集')}
                  onClick={() => navigate(playHash(record.id, record.line, record.ep))}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="section">
          {categoryId === HOME_ID ? <h2 className="section-label">更新推荐</h2> : null}
          {error ? (
            <div className="state">
              <p>{error}</p>
              <Chip label="重试" onClick={reload} radius={10} size="md" />
            </div>
          ) : loading ? (
            <SkeletonGrid />
          ) : items.length === 0 ? (
            <div className="state">
              <p>{categoryId === HOME_ID ? '首页暂时没有推荐内容，点上面的分类看看' : '这个分类没有内容'}</p>
            </div>
          ) : (
            <div className="poster-grid">
              {items.map((item) => (
                <PosterCard
                  key={item.id}
                  item={item}
                  onClick={() => navigate(detailHash(item.id))}
                />
              ))}
            </div>
          )}
          <div ref={sentinelRef} className="sentinel" aria-hidden="true" />
          {loadingMore ? <p className="muted center">正在加载更多…</p> : null}
        </section>
      </div>
    </div>
  );
}
