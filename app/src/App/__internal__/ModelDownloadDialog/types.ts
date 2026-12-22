interface DetectionModel {
  name: string;
  source: string;
  url: string;
  bytes: number;
}

export interface ModelDownloadInfo {
  models: DetectionModel[];
  proxyEnabled: boolean;
}

export interface ModelDownloadDialogProps {
  info: ModelDownloadInfo;
  downloading: boolean;
  error?: string;
  onDownload: () => void;
  onCancel: () => void;
}
