import type { DatasetImportRequest, DatasetIncrementalRequest } from '../../api/types';

export interface HomePageProps {}

export interface IncrementalSelection {
  runDir: string;
  id: string;
}

export type DatasetSelection =
  string | DatasetImportRequest | DatasetIncrementalRequest | IncrementalSelection;
