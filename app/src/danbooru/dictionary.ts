import type { TagRecord, TagSuggestion, TagCheck } from './types';
function normalizeTag(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, '_');
}

export function tagInsertionText(tag: string): string {
  // 表情标签中的下划线是名称的一部分。
  return /[\p{L}\p{N}]{2}/u.test(tag) ? tag.replace(/_/g, ' ') : tag;
}

function parseTagCsv(csv: string): TagRecord[] {
  const records = new Map<string, TagRecord>();
  let row: string[] = [];
  let field = '';
  let quoted = false;

  function finishRow() {
    if (!row.length && !field) return;
    row.push(field);
    const tag = row[0]?.trim();
    const category = Number(row[1]);
    const count = Number(row[2]);

    if (
      !tag ||
      row.length !== 4 ||
      !row[1].trim() ||
      !Number.isInteger(category) ||
      !Number.isInteger(count) ||
      count < 30
    ) {
      throw new Error('Danbooru 词表内容无效');
    }
    const key = tag.toLowerCase();
    if (!records.has(key) || records.get(key)!.count < count) {
      records.set(key, {
        tag,
        category,
        count,
        search: normalizeTag(tag),
        aliases: (row[3] ?? '')
          .split(',')
          .map((alias) => alias.trim())
          .filter(Boolean)
          .map((alias) => ({ text: tagInsertionText(alias), search: normalizeTag(alias) })),
      });
    }
    row = [];
    field = '';
  }

  for (let index = csv.charCodeAt(0) === 0xfeff ? 1 : 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && character === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && (character === '\n' || character === '\r')) {
      finishRow();
      if (character === '\r' && csv[index + 1] === '\n') index += 1;
    } else {
      field += character;
    }
  }
  if (field || row.length) finishRow();
  if (quoted || !records.size) throw new Error('Danbooru 词表不完整');
  return [...records.values()].sort((a, b) => b.count - a.count);
}

function suggestion({ tag, category, count }: TagRecord, alias?: string): TagSuggestion {
  return { tag, text: tagInsertionText(tag), category, count, ...(alias ? { alias } : {}) };
}

export function createDictionary(csv: string) {
  const records = parseTagCsv(csv);
  const standard = new Map<string, TagRecord>();
  const aliases = new Map<string, TagRecord[]>();
  for (const record of records) {
    standard.set(record.search, record);
    for (const { search } of record.aliases) {
      const matches = aliases.get(search);
      if (!matches) aliases.set(search, [record]);
      else if (matches.at(-1) !== record) matches.push(record);
    }
  }
  function check(input: string): TagCheck {
    const key = normalizeTag(input);
    const exact = standard.get(key);
    if (exact) return { input, kind: 'standard', matches: [suggestion(exact)] };
    // 多个正式标签可能共用别名，按原表频次保留全部匹配。
    const matches = aliases.get(key);
    if (!matches) return { input, kind: 'unknown', matches: [] };
    return { input, kind: 'alias', matches: matches.map((record) => suggestion(record, input)) };
  }
  function search(query: string, category?: number) {
    // Tab 默认接受首项，完整的 cat 应优先于更常见的 cat ears。
    const exact = check(query).matches.filter((item) => category === undefined || item.category === category);
    return findTagSuggestions(records, query, exact, category);
  }
  return { count: records.length, check, search };
}

function findTagSuggestions(
  records: TagRecord[],
  query: string,
  exact: TagSuggestion[],
  category?: number,
  limit = 7,
): TagSuggestion[] {
  const normalized = normalizeTag(query);
  if (!normalized) return [];
  if (exact.length >= limit) return exact.slice(0, limit);
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^a-zA-Z])${escaped}`);
  const suggestions = [...exact];
  for (const record of records) {
    if (category !== undefined && record.category !== category) continue;
    const matchesTag = pattern.test(record.search);
    const alias = matchesTag ? undefined : record.aliases.find((alias) => pattern.test(alias.search));
    if (!matchesTag && !alias) continue;
    if (exact.some((item) => item.tag === record.tag)) continue;
    suggestions.push(suggestion(record, alias?.text));
    if (suggestions.length >= limit) break;
  }
  return suggestions;
}
