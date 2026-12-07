import {afterEach, describe, expect, it, vi} from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const summary = {
  id,
  status: 'READY',
  createdAt: '2026-12-07T12:00:00.000Z',
  expiresAt: '2026-12-08T12:00:00.000Z',
  downloadedAt: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('data export client', () => {
  it('lists, requests, and downloads user data exports', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {items: [summary]}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {csrfToken: 'csrf'}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: summary})))
      .mockResolvedValueOnce(new Response(JSON.stringify({schemaVersion: 1, userId: owner})));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./data-export-client');
    expect((await client.readDataExports(owner)).items[0]?.id).toBe(id);
    expect((await client.requestDataExport(owner)).status).toBe('READY');
    expect(await client.downloadDataExport(owner, id)).toContain(owner);
  });
});
