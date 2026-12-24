export type DatasetToolSection =
  'training' | 'exports' | 'processing' | 'analysis' | 'scunet' | 'scunetSettings' | 'denoise';

export interface CompletedExport {
  jobId: string;
  runDir: string;
  outputDir: string;
}

export interface SelectedImage {
  file: File;
  url: string;
  width: number;
  height: number;
}
