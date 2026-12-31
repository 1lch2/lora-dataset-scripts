export interface CleaningPageProps {
  token: string;
  active: boolean;
  currentRunDir?: string;
  onCleaned: (job: CleaningStatus) => void;
}

export interface CleaningImage {
  id: number;
  path: string;
  bytes: number;
  width: number;
  height: number;
  score: number;
  caption: string | null;
  workCaptions?: string[];
  workImage?: string;
  error?: string;
}

export interface CleaningGroup {
  ids: number[];
  kind: 'exact' | 'copy' | 'variant' | 'review';
  versions: { ids: number[]; best: number; reason: string; exact: boolean }[];
  conflict: string;
}

export interface CleaningResult {
  id: string;
  directory: string;
  runDir?: string;
  images: CleaningImage[];
  groups: CleaningGroup[];
}

export type CleaningSave = {
  id: string;
  keep: number[];
  reviewed: number[];
} & (
  | { output: string }
  | { inPlace: true; deleteIds: number[]; deleteCaptions: string[]; deleteWorkImages: string[] }
);

export interface CleaningStatus {
  id: string;
  status: 'idle' | 'scanning' | 'ready' | 'saving' | 'complete' | 'failed' | 'cancelled';
  phase: string;
  done: number;
  total: number;
  directory: string;
  runDir?: string;
  recursive: boolean;
  output: string;
  inPlace: boolean;
  deleted: number;
  deletedCaptions: number;
  error: string;
}

export interface CleaningModel {
  ready: boolean;
  bytes: number;
  source: string;
  proxyEnabled: boolean;
}
