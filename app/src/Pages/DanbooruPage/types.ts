export interface TaskOptions {
  mode: 'all' | 'count' | 'selected';
  count: number;
  directory: string;
  subdirectory?: string;
  saveTags: boolean;
  saveJson: boolean;
}

export interface DownloadTask extends TaskOptions {
  query: string;
  ids: number[];
  excludedIds: number[];
  id: string;
  status: 'pending' | 'running' | 'stopping' | 'stopped' | 'completed' | 'failed';
  stage: 'search' | 'download' | 'idle';
  done: number;
  total: number;
  downloaded: number;
  skipped: number;
  failed: number;
  elapsed: number;
  eta: number | null;
  errors: string[];
  errorCode: string | null;
}

export interface Account {
  id: number;
  name: string;
  level: number;
}

export interface DanbooruLogin {
  login: string;
  apiKey: string;
  account: Account;
}

export interface DanbooruState {
  account: Account | null;
  blacklist: string;
  date: string;
  tasks: DownloadTask[];
}

export interface Post {
  id: number;
  rating: 'g' | 's' | 'q' | 'e';
  tag_string: string;
  tag_string_character?: string;
  tag_string_copyright?: string;
  tag_string_artist?: string;
  tag_string_general?: string;
  tag_string_meta?: string;
  score: number;
  fav_count: number;
  image_width: number;
  image_height: number;
  file_ext: string;
  file_size?: number;
  filename: string;
  uploader_id: number;
  uploader_name?: string;
  created_at?: string;
  source?: string;
  is_pending: boolean;
  is_flagged: boolean;
  md5: string;
}

export interface SearchPage {
  searchKey: string;
  posts: Post[];
  hasNext: boolean;
  page: number;
  query: string;
}

export type AccountChange =
  | { action: 'login'; login: string; apiKey: string }
  | { action: 'sync' | 'logout' }
  | { action: 'blacklist'; blacklist: string };

export type TaskChange =
  | (TaskOptions & { action: 'add'; query: string; ids: number[]; excludedIds: number[] })
  | { action: 'start' | 'stop'; id: string };
