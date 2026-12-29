import type { DatasetIncrementalRequest, DatasetInfo } from '../../../../api/types';

export interface IncrementalDialogProps {
  dataset: DatasetInfo;
  pending: boolean;
  error?: string;
  /**
   * 将所选目录的图片添加到当前角色的增量批次。
   */
  onAdd: (request: DatasetIncrementalRequest) => void;
  /**
   * 取消新增并返回管理列表。
   */
  onClose: () => void;
}
