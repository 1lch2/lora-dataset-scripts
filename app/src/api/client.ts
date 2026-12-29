import type {
  DatasetImportRequest,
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
export const getRunInfo = () => request<RunInfo>('/api/state');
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
export const updateReview = (data: EditRequest, token: string) =>
  request<EditResult>('/api/edit', data, token);
export const previewExport = async (runDir: string, exportSettings: ExportSettings, token: string) => {
  const { result } = await request<{ result: ExportPreview }>(
    '/api/edit',
    { action: 'preview_export', runDir, exportSettings },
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
  runDir: string,
  costumeReference: TagAuditReference,
  audit: TagAuditOptions,
  token: string,
  externalConsent?: TagAuditExternalConsent,
  credential?: TagAuditCredential,
) =>
  request<{ result: { description: string } }>(
    '/api/edit',
    { action: 'describe_costume', runDir, costumeReference, audit, externalConsent, credential },
    token,
  );

export const addAuditFeature = (runDir: string, fields: TagAuditFeatureFields, token: string) =>
  request<EditResult>('/api/tag-audit/feature', { action: 'save_feature', runDir, ...fields }, token);
export const updateAuditFeature = (
  runDir: string,
  featureId: string,
  fields: TagAuditFeatureFields,
  token: string,
) =>
  request<EditResult>(
    '/api/tag-audit/feature',
    { action: 'save_feature', runDir, featureId, ...fields },
    token,
  );
export const deleteAuditFeature = (runDir: string, featureId: string, token: string) =>
  request<EditResult>('/api/tag-audit/feature', { action: 'delete_feature', runDir, featureId }, token);

export const getLoraFilesInfo = (directory: string) =>
  request<LoraFilesInfo>(`/api/lora/files?directory=${encodeURIComponent(directory)}`);
export const renameLoraFiles = (directory: string, changes: LoraRenameChange[], token: string) =>
  request<LoraRenameResult>('/api/lora/rename', { directory, changes }, token);
