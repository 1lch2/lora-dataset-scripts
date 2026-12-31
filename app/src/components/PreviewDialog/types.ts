import type { ReactNode } from 'react';

export interface PreviewDialogProps {
  image: string;
  images?: string[];
  alt: string;
  sidebar?: ReactNode;
  onDownload?: () => void;
  onClose: () => void;
}
