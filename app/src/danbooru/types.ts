export interface AutocompleteOption {
  tag: string;
  text: string;
  category?: number;
  count?: number;
  alias?: string;
}

export interface TagSuggestion extends AutocompleteOption {
  category: number;
  count: number;
}

export interface TagRecord {
  tag: string;
  category: number;
  count: number;
  search: string;
  aliases: { text: string; search: string }[];
}

export interface TagCheck {
  input: string;
  kind: 'standard' | 'alias' | 'unknown';
  matches: TagSuggestion[];
}

export type TagQuery =
  { type: 'info' } | { type: 'search'; query: string; category?: number } | { type: 'check'; tags: string[] };
export interface TagRequest {
  id: number;
  date: string;
  query: TagQuery;
}
export type TagResponse =
  { id: number; error: string } | { id: number; result: { count: number } | TagSuggestion[] | TagCheck[] };
