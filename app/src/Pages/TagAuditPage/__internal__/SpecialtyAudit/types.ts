import type {
  TagAuditOptions,
  TagAuditSpecialtyObservation,
  TagAuditSpecialtyState,
} from '../../../../api/types';

export interface SpecialtyAuditProps {
  options: TagAuditOptions;
  disabled: boolean;
  onBatch: (scopeId: string) => void;
  onOpenCostumeReference: () => void;
}

export type SpecialtyFilter =
  TagAuditSpecialtyState | 'all' | 'unchecked' | 'failed' | 'stale' | 'reviewed' | 'conflict';

export interface SpecialtyObservationProps {
  label: string;
  result: TagAuditSpecialtyObservation;
}
