import { describe, expect, it } from 'vitest';
import { DEFAULT_DEV_ADMIN_URL, resolveAdminEntryUrl } from './admin-entry';

describe('resolveAdminEntryUrl', () => {
  it('本地开发未配置时回退到默认后台地址', () => {
    expect(resolveAdminEntryUrl({ configuredUrl: undefined, isDev: true })).toBe(DEFAULT_DEV_ADMIN_URL);
    expect(resolveAdminEntryUrl({ configuredUrl: '   ', isDev: true })).toBe(DEFAULT_DEV_ADMIN_URL);
  });

  it('生产构建未配置时返回 null 以自动隐藏入口', () => {
    expect(resolveAdminEntryUrl({ configuredUrl: undefined, isDev: false })).toBeNull();
    expect(resolveAdminEntryUrl({ configuredUrl: '', isDev: false })).toBeNull();
  });

  it('生产模式仅接受合法 HTTPS 地址，开发模式接受 HTTP 与 HTTPS', () => {
    expect(resolveAdminEntryUrl({ configuredUrl: 'https://admin.lumi.example.com', isDev: false })).toBe('https://admin.lumi.example.com/');
    expect(resolveAdminEntryUrl({ configuredUrl: 'http://127.0.0.1:5174', isDev: false })).toBeNull();
    expect(resolveAdminEntryUrl({ configuredUrl: 'http://127.0.0.1:4174', isDev: true })).toBe('http://127.0.0.1:4174/');
  });

  it('支持同站点相对路径挂载（如 /admin/）并拒绝协议相对或非法路径', () => {
    expect(resolveAdminEntryUrl({ configuredUrl: '/admin/', isDev: false })).toBe('/admin/');
    expect(resolveAdminEntryUrl({ configuredUrl: '/admin', isDev: true })).toBe('/admin');
    expect(resolveAdminEntryUrl({ configuredUrl: '//evil.example/admin', isDev: false })).toBeNull();
    expect(resolveAdminEntryUrl({ configuredUrl: '/admin\\bad', isDev: false })).toBeNull();
  });

  it('拒绝非法协议、格式错误和含凭据的链接', () => {
    expect(resolveAdminEntryUrl({ configuredUrl: 'javascript:alert(1)', isDev: true })).toBeNull();
    expect(resolveAdminEntryUrl({ configuredUrl: 'not-a-url', isDev: true })).toBeNull();
    expect(resolveAdminEntryUrl({ configuredUrl: 'https://user:pass@admin.lumi.example.com', isDev: false })).toBeNull();
  });
});
