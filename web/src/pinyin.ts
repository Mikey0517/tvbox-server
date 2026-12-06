import { fetchNames } from './api';

/**
 * 片名拼音首字母索引：输入 MHLS 能补出「猫和老鼠」。
 * 片名清单来自 /api/cms/names，拼音转换用 pinyin-pro（按需动态加载，不进首屏）。
 */
let indexPromise: Promise<{ names: string[]; initials: string[] }> | null = null;

async function buildIndex(): Promise<{ names: string[]; initials: string[] }> {
  const names = await fetchNames();
  if (names.length === 0) return { names: [], initials: [] };
  const { pinyin } = await import('pinyin-pro');
  const initials = names.map((name) =>
    pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase(),
  );
  return { names, initials };
}

function ensureIndex(): Promise<{ names: string[]; initials: string[] }> {
  if (!indexPromise) {
    indexPromise = buildIndex().catch(() => ({ names: [], initials: [] }));
  }
  return indexPromise;
}

/** 按拼音首字母前缀找片名；名字短的排前面（MHLS 先给「猫和老鼠」）。 */
export async function suggestByInitials(keyword: string, limit: number): Promise<string[]> {
  const lower = keyword.toLowerCase();
  if (!/^[a-z0-9]+$/.test(lower) || lower.length < 2) return [];
  const { names, initials } = await ensureIndex();
  const hits: string[] = [];
  for (let i = 0; i < names.length && hits.length < limit * 3; i += 1) {
    if (initials[i].startsWith(lower)) hits.push(names[i]);
  }
  return [...new Set(hits)].sort((a, b) => a.length - b.length).slice(0, limit);
}

/** 单个片名的首字母（建议列表里做「包含」匹配用）。 */
export async function initialsOf(name: string): Promise<string> {
  try {
    const { pinyin } = await import('pinyin-pro');
    return pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
  } catch {
    return '';
  }
}
