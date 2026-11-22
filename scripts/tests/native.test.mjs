import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateNativeConfig, verifyNativeAssets, inspectAndroidTools } from '../lib/native-checks.mjs';

const parent = resolve(fileURLToPath(new URL('../../artifacts/qa/', import.meta.url)));
async function fixture(run) {
  await mkdir(parent, { recursive: true });
  const dir = resolve(await mkdtemp(join(parent, 'native-fixture-')));
  try { await run(dir); } finally {
    // Check the final absolute target before removing this test's own fixture.
    assert.equal(dirname(dir), parent);
    assert(basename(dir).startsWith('native-fixture-'));
    await rm(dir, { recursive: true, force: true });
  }
}
async function buildTrees(dir) {
  for (const name of ['web', 'android']) {
    await mkdir(join(dir, name, 'assets'), { recursive: true });
    await writeFile(join(dir, name, 'index.html'), '<div id="root"></div>');
    await writeFile(join(dir, name, 'assets/main.js'), 'current build');
  }
  return [join(dir, 'web'), join(dir, 'android')];
}

test('拒绝远程加载、任意导航和错误 webDir，不改变原配置', async () => {
  const config = JSON.parse(await readFile(new URL('../../apps/mobile/capacitor.config.json', import.meta.url)));
  for (const changed of [
    { ...config, server: { ...config.server, url: 'https://example.com' } },
    { ...config, server: { ...config.server, allowNavigation: ['*'] } },
    { ...config, webDir: 'https://example.com' },
  ]) assert.throws(() => validateNativeConfig(changed));
  assert.equal(config.server.url, undefined);
});

test('缺失或旧版 JDK、缺失 SDK 显式不就绪，不启动 Java 下载器', async () => fixture(async dir => {
  const env = { JAVA_HOME: join(dir, 'jdk'), ANDROID_HOME: join(dir, 'sdk') };
  assert.equal((await inspectAndroidTools(env, 'win32')).ready, false);
  await mkdir(env.JAVA_HOME);
  await writeFile(join(env.JAVA_HOME, 'release'), 'JAVA_VERSION="11.0.16"');
  const report = await inspectAndroidTools(env, 'win32');
  assert.equal(report.javaMajor, 11);
  assert.equal(report.ready, false);
  assert.equal(report.issues.length, 3);
}));

test('工具链文件齐全才通过文件预检，adb 缺失单独报告（合成目录不证明真实 SDK 可编译）', async () => fixture(async dir => {
  const env = { JAVA_HOME: join(dir, 'jdk'), ANDROID_SDK_ROOT: join(dir, 'sdk') };
  const paths = ['jdk/bin/java.exe', 'jdk/bin/javac.exe', 'sdk/platforms/android-36/android.jar', 'sdk/build-tools/36.0.0/aapt2.exe'];
  for (const path of paths) { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), 'fixture'); }
  await writeFile(join(env.JAVA_HOME, 'release'), 'JAVA_VERSION="21.0.1"');
  const report = await inspectAndroidTools(env, 'win32');
  assert.equal(report.ready, true);
  assert.equal(report.adb, false);
  assert.deepEqual(report.buildTools, ['36.0.0']);
  await rm(join(dir, 'sdk/platforms/android-36/android.jar'));
  assert.equal((await inspectAndroidTools(env, 'win32')).ready, false);
}));

test('同步资源逐文件一致，允许 Capacitor 生成的 Cordova 桥接文件', async () => fixture(async dir => {
  const [source, target] = await buildTrees(dir);
  await writeFile(join(target, 'cordova.js'), 'bridge');
  assert.equal(await verifyNativeAssets(source, target), 2);
}));

test('同名但字节不同的旧资源不能通过', async () => fixture(async dir => {
  const [source, target] = await buildTrees(dir);
  await writeFile(join(target, 'assets/main.js'), 'stale build');
  await assert.rejects(verifyNativeAssets(source, target), /不一致/);
}));

test('遗漏构建文件不能通过', async () => fixture(async dir => {
  const [source, target] = await buildTrees(dir);
  await rm(join(target, 'assets/main.js'));
  await assert.rejects(verifyNativeAssets(source, target));
}));

test('额外遗留资源不能通过，避免旧包文件混入新构建', async () => fixture(async dir => {
  const [source, target] = await buildTrees(dir);
  await writeFile(join(target, 'assets/stale.js'), 'stale');
  await assert.rejects(verifyNativeAssets(source, target), /过期或未知/);
}));
