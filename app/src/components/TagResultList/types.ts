export type TagSort = 'confidence' | 'alpha' | 'count';
export type TagSortOrder = 'desc' | 'asc';

export interface TagSorting {
  sort: TagSort;
  order: TagSortOrder;
}

export interface PreviewTag {
  name: string;
  score?: number;
  count: number;
}

export interface TagResultListProps {
  tags: PreviewTag[];
  showCount: boolean;
  /**
   * 传入筛选前的最高频次时，色条表示相对频次。
   */
  maxCount?: number;
}
