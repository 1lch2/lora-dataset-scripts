import type {
  DatasetImportRequest,
  DatasetIncrementalRequest,
  DatasetDirectorySelection,
  DatasetListInfo,
  DatasetThumbnailOption,
  DatasetOpenResult,
  EditRequest,
  EditResult,
  ExportPreview,
  ExportSettings,
  JobInfo,
  LoraFilesInfo,
  LoraRenameChange,
  LoraRenameResult,
  RunInfo,
  SessionInfo,
  TagAuditCredential,
  TagAuditCostumeEndpointType,
  TagAuditExternalConsent,
  TagAuditFeatureFields,
  TagAuditOptions,
  TagAuditReference,
} from './types';

async function requestResponse(url: string, data?: unknown, token?: string, signal?: AbortSignal) {
  const response = await fetch(
    url,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Review-Token': token || '' },
          body: JSON.stringify(data),
          signal,
        },
  );
  if (!response.ok) {
    const body = await response.json();
    throw Object.assign(Error(body.error || '请求失败'), { code: body.code });
  }
  return response;
}
export async function request<T>(url: string, data?: unknown, token?: string): Promise<T> {
  return (await requestResponse(url, data, token)).json();
}
export async function getDanbooruOriginal(id: number, searchKey: string, token: string, signal: AbortSignal) {
  return (await requestResponse('/api/danbooru/original', { id, searchKey }, token, signal)).blob();
}
export const getSessionInfo = () => request<SessionInfo>('/api/session');
export const getRunInfo = () => request<RunInfo>('/api/state?compact=1');
export const getJobInfo = () => request<JobInfo>('/api/job');
export const getAllDatasetList = () => request<DatasetListInfo>('/api/datasets');
export const getDatasetThumbnailList = (runDir: string) =>
  request<{ options: DatasetThumbnailOption[]; autoUrl: string | null }>(
    `/api/datasets/thumbnail-options?runDir=${encodeURIComponent(runDir)}`,
  );
export const updateDatasetSettings = (
  runDir: string,
  copyright: string,
  danbooruDate: string,
  token: string,
  inputDir?: string,
  thumbnailChoice?: string,
) =>
  request<{ ok: boolean }>(
    '/api/datasets/copyright',
    { runDir, copyright, danbooru_date: danbooruDate, input_dir: inputDir, thumbnailChoice },
    token,
  );
export const deleteDataset = (runDir: string, token: string) =>
  request<{ ok: boolean; currentDeleted: boolean }>('/api/datasets/delete', { runDir }, token);
export const selectDatasetDirectory = (token: string) =>
  request<DatasetDirectorySelection>('/api/datasets/select-directory', {}, token);
export const importDataset = (data: DatasetImportRequest, token: string) =>
  request<DatasetOpenResult>('/api/datasets/import', data, token);
export const openDataset = (runDir: string, token: string) =>
  request<DatasetOpenResult>('/api/datasets/open', { runDir }, token);
export const addIncrementalDataset = (data: DatasetIncrementalRequest, token: string) =>
  request<DatasetOpenResult>('/api/datasets/incremental', data, token);
export const openIncrementalDataset = (runDir: string, id: string, token: string) =>
  request<DatasetOpenResult>('/api/datasets/incremental/open', { runDir, id }, token);
export const discardIncrementalRedo = (runDir: string, id: string, token: string) =>
  request<{ ok: boolean; currentChanged: boolean }>(
    '/api/datasets/incremental/discard',
    { runDir, id },
    token,
  );

/** 同一运行目录可切换完整数据集和增量批次，提交时核对操作范围。 */
function reviewScope(state?: RunInfo) {
  return { runDir: state?.config.run_dir, incrementalId: state?.incremental?.id };
}

export const updateReview = (data: EditRequest, token: string, state: RunInfo | undefined) =>
  request<EditResult>('/api/edit', { ...reviewScope(state), ...data }, token);
export const previewExport = async (state: RunInfo, exportSettings: ExportSettings, token: string) => {
  const { result } = await request<{ result: ExportPreview }>(
    '/api/edit',
    { action: 'preview_export', ...reviewScope(state), exportSettings },
    token,
  );
  return result;
};
export const unloadForgeCheckpoint = (token: string) =>
  request<{ ok: boolean }>('/api/forge/unload-checkpoint', {}, token);

export const getAllAuditModelList = (
  endpoint: string,
  endpointType: TagAuditCostumeEndpointType,
  apiKey: string,
  token: string,
) =>
  request<{ models: string[] }>(
    '/api/audit/models',
    { endpoint, endpointType, apiKey: apiKey.trim() || undefined },
    token,
  );

export const describeAuditCostume = (
  state: RunInfo,
  costumeReference: TagAuditReference,
  audit: TagAuditOptions,
  token: string,
  externalConsent?: TagAuditExternalConsent,
  credential?: TagAuditCredential,
) =>
  request<{ result: { description: string } }>(
    '/api/edit',
    {
      action: 'describe_costume',
      ...reviewScope(state),
      costumeReference,
      audit,
      externalConsent,
      credential,
    },
    token,
  );

export const addAuditFeature = (state: RunInfo, fields: TagAuditFeatureFields, token: string) =>
  request<EditResult>(
    '/api/tag-audit/feature',
    { action: 'save_feature', ...reviewScope(state), ...fields },
    token,
  );
export const updateAuditFeature = (
  state: RunInfo,
  featureId: string,
  fields: TagAuditFeatureFields,
  token: string,
) =>
  request<EditResult>(
    '/api/tag-audit/feature',
    { action: 'save_feature', ...reviewScope(state), featureId, ...fields },
    token,
  );
export const deleteAuditFeature = (state: RunInfo, featureId: string, token: string) =>
  request<EditResult>(
    '/api/tag-audit/feature',
    { action: 'delete_feature', ...reviewScope(state), featureId },
    token,
  );

export const getLoraFilesInfo = (directory: string) =>
  request<LoraFilesInfo>(`/api/lora/files?directory=${encodeURIComponent(directory)}`);
export const renameLoraFiles = (directory: string, changes: LoraRenameChange[], token: string) =>
  request<LoraRenameResult>('/api/lora/rename', { directory, changes }, token);
