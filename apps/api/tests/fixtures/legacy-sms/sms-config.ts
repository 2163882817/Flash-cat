export type SmsChannelConfig = Readonly<{ channel: 'disabled' }> |
  Readonly<{ channel: 'isolated-test'; environment: 'development' | 'test' }>;

export function readSmsChannelConfig(env: Record<string, string | undefined>): SmsChannelConfig {
  const channel = env.LUMI_SMS_CHANNEL ?? 'disabled';
  if (channel === 'disabled') return Object.freeze({ channel });
  const environment = env.NODE_ENV;
  if (channel !== 'isolated-test' || (environment !== 'development' && environment !== 'test')) {
    throw new Error('短信测试通道配置无效');
  }
  return Object.freeze({ channel, environment });
}
