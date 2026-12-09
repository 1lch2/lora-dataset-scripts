const STORAGE_PREFIX = 'tag-audit:costume-description-key:';

export function costumeDescriptionEndpoint(endpoint: string) {
  return endpoint.trim().replace(/\/+$/, '');
}

export function getCostumeDescriptionApiKey(endpoint: string) {
  try {
    return localStorage.getItem(STORAGE_PREFIX + costumeDescriptionEndpoint(endpoint)) ?? '';
  } catch {
    return '';
  }
}

export function saveCostumeDescriptionApiKey(endpoint: string, apiKey: string) {
  const storageKey = STORAGE_PREFIX + costumeDescriptionEndpoint(endpoint);
  if (apiKey) {
    localStorage.setItem(storageKey, apiKey);
  } else {
    localStorage.removeItem(storageKey);
  }
}
import type { TagAuditCredential, TagAuditExternalConsent } from '../../api/types';

export function confirmedExternalRequest(model: Pick<TagAuditExternalConsent, 'endpoint' | 'model'>) {
  const endpoint = costumeDescriptionEndpoint(model.endpoint);
  const apiKey = getCostumeDescriptionApiKey(endpoint);
  const externalConsent: TagAuditExternalConsent = { endpoint, model: model.model, sfwConfirmed: true };
  const credential: TagAuditCredential | undefined = apiKey ? { endpoint, apiKey } : undefined;
  return { externalConsent, credential };
}
