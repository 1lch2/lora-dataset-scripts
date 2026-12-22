import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { request } from '../api/client';
import type { ModelDownloadInfo } from '../App/__internal__/ModelDownloadDialog';
import type { ModelCheck, ModelPrompt } from './types';

export function useDetectionModels(token: string) {
  const [prompt, setPrompt] = useState<ModelPrompt>();
  const download = useMutation({
    mutationFn: ({ check, info }: ModelPrompt) =>
      request<ModelDownloadInfo>('/api/detection-models/download', { ...check, confirmed: info }, token),
    onSuccess: (info, current) => {
      if (info.models.length) {
        setPrompt({ ...current, info });
        return;
      }
      setPrompt(undefined);
      current.resolve(true);
    },
  });
  const checkModels = useMutation({
    mutationFn: async (check: ModelCheck) => {
      const info = await request<ModelDownloadInfo>('/api/detection-models/status', check, token);
      if (!info.models.length) return true;
      download.reset();
      return new Promise<boolean>((resolve) => setPrompt({ check, info, resolve }));
    },
  });
  return {
    ensureModels: checkModels.mutateAsync,
    checkingModels: checkModels.isPending,
    modelDialog: prompt && {
      info: prompt.info,
      downloading: download.isPending,
      error: download.error?.message,
      onDownload: () => download.mutate(prompt),
      onCancel: () => {
        setPrompt(undefined);
        prompt.resolve(false);
      },
    },
  };
}
