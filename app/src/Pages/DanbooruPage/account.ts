import type { DanbooruLogin } from './types';

export const ACCOUNT_KEY = 'danbooru:account';

export function readDanbooruLogin(): DanbooruLogin | null {
  try {
    const stored = localStorage.getItem(ACCOUNT_KEY);
    if (!stored) return null;
    const data = JSON.parse(stored);
    if (
      typeof data?.login !== 'string' ||
      !data.login.trim() ||
      typeof data.apiKey !== 'string' ||
      !data.apiKey.trim() ||
      !Number.isSafeInteger(data.account?.id) ||
      data.account.id < 1 ||
      typeof data.account.name !== 'string' ||
      !data.account.name.trim() ||
      !Number.isSafeInteger(data.account.level)
    )
      return null;
    return data;
  } catch {
    return null;
  }
}

export function saveDanbooruLogin(data: DanbooruLogin | null) {
  try {
    if (data) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(data));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    throw new Error(
      data ? '无法在浏览器中保存登录信息，请检查网站存储权限。' : '无法清除登录信息，请清除此网站的数据。',
    );
  }
}

/** 仅在发起需要账号权限的请求时读取密钥，避免放入查询缓存或任务参数。 */
export function getDanbooruCredential() {
  const saved = readDanbooruLogin();
  if (saved) return { login: saved.login, apiKey: saved.apiKey, id: saved.account.id };
}
