import type { TagAuditExternalPreview, TagAuditModelOptions, TagAuditReference } from '../../../../api/types';

export interface AuditUploadDialogProps {
  model: TagAuditModelOptions;
  images: (TagAuditReference & { name: string; url: string })[];
  preview?: TagAuditExternalPreview;
  onPreview?: (excludeImages: TagAuditReference[]) => Promise<unknown>;
  onLocal: () => void;
  onClose: (confirmed: boolean) => void;
}
