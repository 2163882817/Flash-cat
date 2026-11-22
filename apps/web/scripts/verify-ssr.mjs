import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

// Start the built app on a temporary loopback port, never use a real service.
const reserve = createServer();
await new Promise((resolve, reject) => { reserve.once('error', reject); reserve.listen(0, '127.0.0.1', resolve); });
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const require = createRequire(import.meta.url);
const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: new URL('../', import.meta.url), env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let output = '';
let launchError;
server.on('error', error => { launchError = error; });
server.stdout.on('data', data => { output = (output + data).slice(-6000); });
server.stderr.on('data', data => { output = (output + data).slice(-6000); });
const root = `http://127.0.0.1:${port}`;
const get = path => fetch(root + path, { signal: AbortSignal.timeout(10000), redirect: 'manual' });

try {
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (launchError) throw launchError;
    if (server.exitCode !== null) throw new Error('Next.js failed to start: ' + output);
    try { if ((await get('/samples')).status === 200) { ready = true; break; } } catch { /* bounded startup retry */ }
    await delay(250);
  }
  assert(ready, 'SSR startup timed out: ' + output);
  const id = '123e4567-e89b-42d3-a456-426614174000';
  const response = await get('/samples/posts/' + id);
  assert.equal(response.status, 200);
  const html = await response.text();
  // Fetch never executes scripts: check real markup, not embedded RSC JSON.
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  assert.match(markup, /<h1[^>]*>怎样把提问写得更清楚？<\/h1>/);
  assert.match(markup, /<p>先说明你遇到了什么/);
  assert.match(markup, /<title>怎样把提问写得更清楚？ · 噜咪营地<\/title>/);
  assert.match(markup, /<meta name="description" content="带上版本/);
  assert.match(markup, /<meta name="robots" content="noindex, nofollow"/);
  assert.match(markup, /href="https:\/\/nextjs.org\/docs\/app\/getting-started\/server-and-client-components"/);
  assert.match(markup, /2026年10月28日 10:00/);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert(!html.includes('SSR_PRIVATE_REVISION_SENTINEL'));
  for (const suffix of ['1', '2', '3', '9']) {
    const invalid = await get('/samples/posts/' + id.slice(0, -1) + suffix);
    assert.equal(invalid.status, 404, 'Unavailable post must return HTTP 404');
    const body = await invalid.text();
    assert(body.includes('这篇内容暂时无法查看'));
    assert(!body.includes('SSR_PRIVATE_REVISION_SENTINEL'));
    assert(!body.includes('怎样把提问写得更清楚？'));
  }
  assert.equal((await get('/samples/posts/invalid-id')).status, 404);
  assert.equal((await get('/unknown-page')).status, 404);
  console.log('SSR 验证通过：初始 HTML 含标题/正文/来源/元数据，上海时间、no-store、noindex 及六种失效路径 404；无脚本执行。');
} finally {
  server.kill();
  await Promise.race([new Promise(resolve => server.once('exit', resolve)), delay(5000)]);
}
