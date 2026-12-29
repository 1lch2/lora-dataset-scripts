export interface PreviewDialogProps {
  image: string;
  images?: string[];
  alt: string;
  onDownload?: () => void;
  onClose: () => void;
}
