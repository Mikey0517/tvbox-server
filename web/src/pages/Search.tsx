import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchHotWords, fetchSearch } from '../api';
import { Chip } from '../components/Chip';
import { PosterCard } from '../components/PosterCard';
import { navigate, searchHash } from '../router';
import { addSearchHistory, readSearchHistory } from '../store';
import { suggestByInitials } from '../pinyin';
import { showToast } from '../toast';
import type { VodItem } from '../types';

/** 字母键盘：A–Z、0–9 连续排，每行 6 个，第一格是「⌨」换键盘键。 */
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');

function letterRows(): string[][] {
  const rows: string[][] = [['⌨', ...ALNUM.slice(0, 5)]];
  for (let index = 5; index < ALNUM.length; index += 6) {
    rows.push(ALNUM.slice(index, index + 6));
  }
  return rows;
}

/** ⌨ 切到的「数字键盘」。 */
const DIGIT_ROWS: string[][] = [
  ['⌨', '1', '2', '3', '4', '5'],
  ['6', '7', '8', '9', '0'],
];

function Icon({ children, size = 20 }: { children: React.ReactNode; size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function KeyTile({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button type="button" className="key" onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}

interface InputViewProps {
  hot: string[];
  history: string[];
  onSubmitted: (word: string) => void;
}

/** 搜索输入页：左历史 / 中输入键盘 / 右热搜建议。 */
function SearchInputView({ hot, history, onSubmitted }: InputViewProps): JSX.Element {
  const [query, setQuery] = useState('');
  const [digitKeyboard, setDigitKeyboard] = useState(false);
  const [initialHits, setInitialHits] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const keyword = query.trim();

  // 纯字母时用片名清单做拼音首字母补全：MHLS → 猫和老鼠
  useEffect(() => {
    let cancelled = false;
    if (!/^[A-Za-z0-9]+$/.test(keyword) || keyword.length < 2) {
      setInitialHits([]);
      return;
    }
    void suggestByInitials(keyword, 8).then((hits) => {
      if (!cancelled) setInitialHits(hits);
    });
    return () => {
      cancelled = true;
    };
  }, [keyword]);

  const suggestions = useMemo(() => {
    if (!keyword) return [];
    const lower = keyword.toLowerCase();
    const seen = new Set<string>([keyword]);
    const result: string[] = [];
    // 拼音首字母命中的片名原样保留（"猫和老鼠" 里并没有 mhls 这几个字母）
    for (const word of initialHits) {
      if (result.length >= 12) break;
      if (!word || seen.has(word)) continue;
      seen.add(word);
      result.push(word);
    }
    // 历史 / 热搜里再按字面包含筛一遍
    for (const word of [...history, ...hot]) {
      if (result.length >= 12) break;
      if (!word || seen.has(word)) continue;
      if (!word.toLowerCase().includes(lower)) continue;
      seen.add(word);
      result.push(word);
    }
    return result;
  }, [keyword, initialHits, history, hot]);

  const applyEdit = (next: string, caret: number) => {
    setQuery(next);
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(caret, caret);
    });
  };

  const insertChar = (char: string) => {
    const input = inputRef.current;
    const start = input?.selectionStart ?? query.length;
    const end = input?.selectionEnd ?? query.length;
    applyEdit(query.slice(0, start) + char + query.slice(end), start + char.length);
  };

  const eraseChar = () => {
    const input = inputRef.current;
    const start = input?.selectionStart ?? query.length;
    const end = input?.selectionEnd ?? query.length;
    if (start !== end) {
      applyEdit(query.slice(0, start) + query.slice(end), start);
      return;
    }
    if (start === 0) return;
    applyEdit(query.slice(0, start - 1) + query.slice(start), start - 1);
  };

  const moveCaret = (delta: number) => {
    const input = inputRef.current;
    const current = input?.selectionStart ?? query.length;
    const next = Math.min(Math.max(current + delta, 0), query.length);
    if (input) {
      input.focus();
      input.setSelectionRange(next, next);
    }
  };

  const submit = (word?: string) => {
    const target = (word ?? query).trim();
    if (!target) return;
    onSubmitted(target);
  };

  const rows = digitKeyboard ? DIGIT_ROWS : letterRows();
  const title = suggestions.length > 0 ? '建议' : '热搜';
  const sideWords = suggestions.length > 0 ? suggestions : hot;

  return (
    <div className="search-page">
      <section className="search-col search-col-history">
        <h2 className="search-col-title">历史</h2>
        <div className="tag-list">
          {history.length === 0 ? <p className="muted">还没有搜索记录</p> : null}
          {history.map((word) => (
            <Chip key={word} label={word} onClick={() => submit(word)} radius={12} />
          ))}
        </div>
      </section>

      <section className="search-col search-col-main">
        <div className="search-input-row">
          <Icon>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.6-3.6" />
          </Icon>
          <input
            ref={inputRef}
            className="search-input"
            value={query}
            placeholder="关键字…"
            aria-label="搜索关键字"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit();
            }}
          />
        </div>

        <div className="key-row">
          <KeyTile label="扫码推送" onClick={() => showToast('网页版暂不支持扫码推送')}>
            <Icon>
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <path d="M14 14h3v3h-3zM20 14h1M14 20h1M20 20h1" />
            </Icon>
          </KeyTile>
          <KeyTile label="光标左移" onClick={() => moveCaret(-1)}>
            <Icon>
              <path d="M19 12H5" />
              <path d="m11 18-6-6 6-6" />
            </Icon>
          </KeyTile>
          <KeyTile label="光标右移" onClick={() => moveCaret(1)}>
            <Icon>
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </Icon>
          </KeyTile>
          <KeyTile label="删除" onClick={eraseChar}>
            <Icon>
              <path d="M21 5H9L3 12l6 7h12z" />
              <path d="m17 9-5 6M12 9l5 6" />
            </Icon>
          </KeyTile>
          <KeyTile label="搜索" onClick={() => submit()}>
            <Icon>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.6-3.6" />
            </Icon>
          </KeyTile>
          <KeyTile label="回到首页" onClick={() => navigate('#/')}>
            <Icon>
              <path d="M3 11 12 3l9 8" />
              <path d="M6 10v10h12V10" />
            </Icon>
          </KeyTile>
        </div>

        <div className="keyboard">
          {rows.map((row, rowIndex) => (
            <div className="key-row" key={'row-' + rowIndex}>
              {row.map((char, charIndex) =>
                char === '⌨' ? (
                  <KeyTile
                    key={'kb-' + rowIndex}
                    label={digitKeyboard ? '切换字母键盘' : '切换数字键盘'}
                    onClick={() => setDigitKeyboard((previous) => !previous)}
                  >
                    <Icon>
                      <rect x="2" y="6" width="20" height="12" rx="2" />
                      <path d="M6 10h1M10 10h1M14 10h1M18 10h1M6 14h12" />
                    </Icon>
                  </KeyTile>
                ) : (
                  <KeyTile
                    key={'key-' + rowIndex + '-' + charIndex}
                    label={char}
                    onClick={() => insertChar(char)}
                  >
                    <span className="key-char">{char}</span>
                  </KeyTile>
                ),
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="search-col search-col-side">
        <h2 className="search-col-title">{title}</h2>
        <div className="tag-list">
          {sideWords.map((word) => (
            <Chip key={word} label={word} onClick={() => submit(word)} radius={12} />
          ))}
        </div>
      </section>
    </div>
  );
}

/** 搜索结果页：「kw」的搜索结果 + 站点 chip + 6 列网格（搜不到时居中空状态）。 */
function SearchResultsView({ keyword }: { keyword: string }): JSX.Element {
  const [items, setItems] = useState<VodItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [site, setSite] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setSite('');
    fetchSearch(keyword)
      .then((list) => {
        if (cancelled) return;
        setItems(list);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError('搜索失败，请稍后再试');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [keyword]);

  const sites = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of items) {
      if (item.src && !seen.has(item.src)) {
        seen.add(item.src);
        list.push(item.src);
      }
    }
    return list;
  }, [items]);

  const visible = site ? items.filter((item) => item.src === site) : items;

  return (
    <div className="page">
      <header className="results-header">
        <h1 className="results-title">“{keyword}” 的搜索结果</h1>
        <Chip label="返回" onClick={() => navigate('#/search')} radius={20} />
      </header>

      <div className="site-chips">
        <Chip label="全部" selected={site === ''} onClick={() => setSite('')} radius={20} />
        {sites.map((name) => (
          <Chip
            key={name}
            label={name}
            selected={site === name}
            onClick={() => setSite(name)}
            radius={20}
          />
        ))}
        {items.length > 0 ? <span className="muted">结果 {items.length}</span> : null}
      </div>

      <div className="page-scroll">
        {loading ? (
          <div className="poster-grid" aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => (
              <div className="poster-skeleton" key={index} />
            ))}
          </div>
        ) : error ? (
          <div className="state">
            <p>{error}</p>
          </div>
        ) : items.length === 0 ? (
          <div className="state state-center">
            <p className="empty-title">没有搜到「{keyword}」</p>
            <p className="muted">换个词试试</p>
          </div>
        ) : (
          <div className="poster-grid">
            {visible.map((item) => (
              <PosterCard key={item.id} item={item} onClick={() => navigate('#/detail/' + encodeURIComponent(item.id))} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 搜索页入口：有 q 参数就是结果页，否则是输入页。 */
export function Search({ keyword }: { keyword: string }): JSX.Element {
  const [hot, setHot] = useState<string[]>([]);
  const [history, setHistory] = useState<string[]>(() => readSearchHistory());

  useEffect(() => {
    let cancelled = false;
    fetchHotWords().then((words) => {
      if (!cancelled) setHot(words);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (keyword) return <SearchResultsView keyword={keyword} />;

  return (
    <SearchInputView
      hot={hot}
      history={history}
      onSubmitted={(word) => {
        addSearchHistory(word);
        setHistory(readSearchHistory());
        navigate(searchHash(word));
      }}
    />
  );
}
