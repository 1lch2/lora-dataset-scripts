import type { CompletedExport } from '../types';

export interface ExportsPageProps {
  active: boolean;
  initialSelection?: CompletedExport;
}

export interface ExportSummary {
  runDir: string;
  outputDir: string;
  name: string;
  count: number;
  exportedAt: number | null;
}

export interface ExportDetail {
  tiers: { name: string; repeat: number | null; count: number }[];
  tags: { tag: string; count: number }[];
  files: { image: string; caption: string }[];
  unavailable: number;
  snapshot: boolean;
  inputDir?: string;
  sourceCount?: number;
  copyright?: string;
  dropTags?: string[];
}
