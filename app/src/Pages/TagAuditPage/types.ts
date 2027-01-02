import type {
  EditRequest,
  TagAuditCostumeSample,
  TagAuditFeature,
  TagAuditFeatureFields,
  TagAuditFinding,
  TagAuditReference,
} from '../../api/types';

export interface TagAuditPageProps {
  modelSlot: HTMLSpanElement | null;
}

export type AuditMode = 'anomaly' | 'feature' | 'costume';
export type AuditSection = AuditMode | 'specialty' | 'settings';
export type AuditCategory = 'all' | Exclude<TagAuditFinding['category'], 'feature' | 'costume'>;
export type AuditStatus = 'all' | TagAuditFinding['status'];
type ResultStatus = Exclude<AuditStatus, 'all'> | Exclude<TagAuditCostumeSample['status'], 'present'>;
export type AuditFilter = ResultStatus | 'all' | 'alternate';
export type AuditRetryStatus = 'failed' | 'uncertain';
export type AuditClearStatus = AuditRetryStatus | 'pending' | 'stale';

export type AuditConfirmation =
  | { action: 'supplement' | 'remove'; ids: string[]; tags: string[] }
  | { action: 'delete'; feature: TagAuditFeature }
  | {
      action: 'clear';
      mode: AuditMode;
      status: AuditClearStatus;
      category: AuditCategory | 'composition';
      count: number;
      runDir: string;
      auditRunId?: string;
    };

export interface AuditEditRequest extends EditRequest {
  featureIds?: string[];
  featureId?: string;
  auditRunId?: string;
  retryCategory?: AuditMode;
  retryStatus?: AuditRetryStatus;
  retrySample?: TagAuditReference;
}

export interface AuditRow {
  id: string;
  source: string;
  candidate: string;
  name: string;
  status: ResultStatus;
  alternate?: boolean;
  executionId?: string;
  regions?: TagAuditCostumeSample['regions'];
  reason?: string;
  finding?: TagAuditFinding;
}

export type FeatureEdit =
  | {
      action: 'save';
      feature?: TagAuditFeature;
      fields: TagAuditFeatureFields;
    }
  | { action: 'delete'; feature: TagAuditFeature };
