export const DEFAULT_DEV_ADMIN_URL = 'http://127.0.0.1:5174';

export function resolveAdminEntryUrl({
  configuredUrl,
  isDev,
}: {
  configuredUrl?: string;
  isDev: boolean;
}): string | null {
  const trimmed = configuredUrl?.trim();
  if (!trimmed) return isDev ? DEFAULT_DEV_ADMIN_URL : null;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || /[\\\s]/.test(trimmed)) return null;
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.username || url.password) return null;
    if (isDev ? !['http:', 'https:'].includes(url.protocol) : url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}
