import type { TagAuditModelOptions } from '../../../../api/types';

export interface AuditUploadDialogProps {
  model: TagAuditModelOptions;
  images: { name: string; url: string }[];
  onClose: (confirmed: boolean) => void;
}
