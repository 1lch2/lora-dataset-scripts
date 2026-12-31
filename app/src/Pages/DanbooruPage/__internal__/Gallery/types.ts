import type { Post } from '../../types';

export interface GalleryProps {
  token: string;
  searchKey: string;
  posts: Post[];
  isSelected: (id: number) => boolean;
  onToggle: (post: Post) => void;
  onTimeout: () => void;
  onError: (error: Error) => void;
}

export interface TagCount {
  name: string;
  count: number;
  category?: number;
}

export interface OriginalAction {
  post: Post;
  action: 'preview' | 'download';
}
