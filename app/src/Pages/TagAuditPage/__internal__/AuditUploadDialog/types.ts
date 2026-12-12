import type { TagAuditModelOptions } from '../../../../api/types';

export interface AuditUploadDialogProps {
  model: TagAuditModelOptions;
  images: { name: string; url: string }[];
  localCount?: number;
  requestCount?: number;
  referenceBlocked?: boolean;
  onLocal?: () => void;
  onClose: (confirmed: boolean) => void;
}
