import type { ReactNode } from 'react';
import type { JobInfo } from '../../../../api/types';

export interface AuditProgressProps {
  job: JobInfo;
  task: string;
  stopButton: ReactNode;
}
