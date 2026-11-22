import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApiClient } from '@lumi/api-client';
import { createApiApplication } from '../dist/application.js';

// Compiled production module over a real loopback socket; no database or SMS.
const summaries = [];
const app = await createApiApplication(undefined, summary => summaries.push(summary));
let checks = 0;
try {
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const response = await fetch(`${origin}/api/v1/health/live`, {
    headers: { 'x-request-id': 'SYNTHETIC_CLIENT_SECRET', authorization: 'Bearer SYNTHETIC_TOKEN_SECRET' },
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.data, { status: 'ok', check: 'process' });
  assert.equal(body.requestId, response.headers.get('x-request-id'));
  assert.notEqual(body.requestId, 'SYNTHETIC_CLIENT_SECRET');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  checks++;

  const client = createApiClient({ baseUrl: `${origin}/api/v1` });
  assert.deepEqual((await client.request('/health/live', { decode: value => value })).data, { status: 'ok', check: 'process' });
  await assert.rejects(client.request('/missing', { decode: value => value }), { kind: 'http', status: 404, code: 'NOT_FOUND' });
  checks++;

  const missing = await fetch(`${origin}/api/v1/auth/sms/request?token=SYNTHETIC_QUERY_SECRET`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'NOT_FOUND');
  assert.doesNotMatch(JSON.stringify(summaries), /SYNTHETIC/);
  checks++;

  for (const API_PORT of ['SYNTHETIC_CONFIG_SECRET', new URL(origin).port]) {
    const child = spawnSync(process.execPath, [fileURLToPath(new URL('../dist/main.js', import.meta.url))], {
      env: { ...process.env, LUMI_EMAIL_CHANNEL: 'disabled', API_PORT }, encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 1);
    assert.equal(child.stderr.trim(), 'API 启动失败，请检查配置或端口。');
    assert.equal(child.stdout, '');
    checks++;
  }
} finally {
  await app.close();
}
assert.equal(app.getHttpServer().listening, false);
console.log(JSON.stringify({ result: 'passed', checks, transport: 'native HTTP loopback', compiled: true, listenerClosed: true }));
