import {afterEach, describe, expect, it, vi} from 'vitest';
import {decodeLineupReportInput} from '@lumi/contracts';

const lineupId = '11111111-1111-4111-8111-111111111111';
const revisionId = '22222222-2222-4222-8222-222222222222';
const owner = '33333333-3333-4333-8333-333333333333';
const receipt = {
  id: '44444444-4444-4444-8444-444444444444',
  lineupId,
  revisionId,
  revision: 2,
  reason: 'MISINFORMATION',
  details: '说明',
  evidence: '证据',
  status: 'SUBMITTED',
  result: null,
  createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
};
const input = decodeLineupReportInput({
  lineupId,
  revisionId,
  reason: 'MISINFORMATION',
  details: '说明',
  evidence: '证据',
});
const config = () => new Response(JSON.stringify({data: {csrfToken: 'csrf-token'}}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('lineup report client', () => {
  it('reads lineup report receipts with expected account header', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({data: {items: [receipt], hasMore: false, nextCursor: null}})),
    );
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./lineup-report-client');
    const page = await client.readLineupReportReceipts(owner);
    expect(page.items[0]?.revisionId).toBe(revisionId);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'include',
      cache: 'no-store',
      headers: {'X-Expected-Account': owner},
    });
  });

  it('submits lineup report and supports idempotent retry', async () => {
    const key = '11111111-1111-4111-8111-111111111112';
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(config())
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: receipt})));
    vi.stubGlobal('fetch', fetcher);
    const {submitLineupReport} = await import('./lineup-report-client');
    await expect(submitLineupReport(input, key, owner)).rejects.toMatchObject({status: 0});
    expect((await submitLineupReport(input, key, owner)).id).toBe(receipt.id);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
