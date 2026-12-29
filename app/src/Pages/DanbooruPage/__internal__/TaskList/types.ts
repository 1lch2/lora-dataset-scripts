import type { DownloadTask } from '../../types';

export interface TaskListProps {
  tasks: DownloadTask[];
  pending: boolean;
  onAction: (action: 'start' | 'stop', id: string) => void;
}
