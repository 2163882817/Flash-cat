export function readApiConfig(env: Record<string, string | undefined>) {
  const raw = env.API_PORT ?? '4000';
  if (raw.length > 5 || !/^[1-9]/.test(raw) || /[^0-9]/.test(raw) || Number(raw) > 65535) throw new Error('API_PORT 配置无效');
  return Object.freeze({ host: '127.0.0.1' as const, port: Number(raw) });
}
