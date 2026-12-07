import {afterEach, describe, expect, it, vi} from 'vitest';
import {decodeProfileReportInput} from '@lumi/contracts';

const targetUserId = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const receipt = {
  id: '33333333-3333-4333-8333-333333333333',
  targetUserId,
  reason: 'FRAUD',
  details: '冒充官方',
  evidence: '证据',
  status: 'SUBMITTED',
  result: null,
  createdAt: '2026-12-07T12:00:00.000Z',
  updatedAt: '2026-12-07T12:00:00.000Z',
};
const input = decodeProfileReportInput({targetUserId, reason: 'FRAUD', details: '冒充官方', evidence: '证据'});
const config = () => new Response(JSON.stringify({data: {csrfToken: 'csrf-token'}}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('profile report client', () => {
  it('reads receipts and supports idempotent retry on submit', async () => {
    const key = '11111111-1111-4111-8111-111111111112';
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {items: [receipt], hasMore: false, nextCursor: null}})))
      .mockResolvedValueOnce(config())
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: receipt})));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./profile-report-client');
    expect((await client.readProfileReportReceipts(owner)).items[0]?.targetUserId).toBe(targetUserId);
    await expect(client.submitProfileReport(input, key, owner)).rejects.toMatchObject({status: 0});
    expect((await client.submitProfileReport(input, key, owner)).id).toBe(receipt.id);
  });
});
