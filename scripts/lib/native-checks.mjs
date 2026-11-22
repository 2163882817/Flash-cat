import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function validateNativeConfig(config) {
  assert.equal(config.appId, 'com.example.lumicamp', '验证包使用独立测试标识');
  assert.equal(config.webDir, '../../dist', '原生资源必须来自本地 Vite 构建');
  assert.equal(config.server?.url, undefined, '原生包不能使用远程 server.url');
  assert.equal(config.server?.allowNavigation, undefined, '不开放 WebView 任意导航');
  assert.equal(config.server?.androidScheme, 'https');
  assert.equal(config.server?.cleartext, false);
  assert.equal(config.android?.allowMixedContent, false);
  assert.equal(config.android?.webContentsDebuggingEnabled, false);
  assert.equal(config.loggingBehavior, 'none');
}

async function tree(root, prefix = '') {
  const files = [];
  for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
    assert(!item.isSymbolicLink(), '打包资源不能包含符号链接');
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) files.push(...await tree(root, path));
    else if (item.isFile()) files.push(path);
  }
  return files.sort();
}

export async function verifyNativeAssets(source, target) {
  const files = await tree(source);
  assert(files.includes('index.html'), '先执行 Vite 构建');
  const actual = await tree(target);
  const generated = new Set(['cordova.js', 'cordova_plugins.js']);
  for (const path of actual) assert(files.includes(path) || generated.has(path), `原生资源含过期或未知文件：${path}`);
  for (const path of files) {
    const hash = async root => createHash('sha256').update(await readFile(join(root, path))).digest('hex');
    assert.equal(await hash(target), await hash(source), `原生资源与当前构建不一致：${path}`);
  }
  return files.length;
}

const exists = async path => { try { await access(path); return true; } catch { return false; } };

// Read deterministic toolchain files; do not launch Java shims or download tools.
export async function inspectAndroidTools(env = process.env, platform = process.platform) {
  const issues = [];
  const javaHome = env.JAVA_HOME;
  let javaMajor = null;
  if (javaHome) {
    const release = await readFile(join(javaHome, 'release'), 'utf8').catch(() => '');
    const version = release.match(/^JAVA_VERSION="(\d+)(?:\.(\d+))?/m);
    javaMajor = version ? Number(version[1] === '1' ? version[2] : version[1]) : null;
  }
  const suffix = platform === 'win32' ? '.exe' : '';
  if (!javaHome || javaMajor !== 21 || !(await exists(join(javaHome, 'bin', `javac${suffix}`))) || !(await exists(join(javaHome, 'bin', `java${suffix}`)))) {
    issues.push('当前工具链基线要求 JAVA_HOME 指向含 java/javac 的 JDK 21；不能使用失效目录或未经验证的 Java 版本。');
  }
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (!sdk || !(await exists(join(sdk, 'platforms', 'android-36', 'android.jar')))) issues.push('ANDROID_HOME（或 ANDROID_SDK_ROOT）需包含 platforms/android-36/android.jar。');
  const builds = sdk ? await readdir(join(sdk, 'build-tools')).catch(() => []) : [];
  const buildTools = [];
  for (const version of builds) {
    if (/^\d+\.\d+\.\d+$/.test(version) && Number(version.split('.')[0]) >= 35 && await exists(join(sdk, 'build-tools', version, `aapt2${suffix}`))) buildTools.push(version);
  }
  if (!buildTools.length) issues.push('缺少 Android Build Tools（建议 36.0.0，需可用 aapt2）。');
  const adb = !!sdk && await exists(join(sdk, 'platform-tools', `adb${suffix}`));
  return { ready: issues.length === 0, javaHome: javaHome ?? null, javaMajor, sdk: sdk ?? null, buildTools, adb, issues };
}

export async function checkNativeProject(root) {
  const mobile = join(root, 'apps/mobile');
  const config = JSON.parse(await readFile(join(mobile, 'capacitor.config.json'), 'utf8'));
  validateNativeConfig(config);
  const pkg = JSON.parse(await readFile(join(mobile, 'package.json'), 'utf8'));
  for (const name of ['@capacitor/core', '@capacitor/android']) assert.equal(pkg.dependencies[name], '8.5.3');
  assert.equal(pkg.devDependencies['@capacitor/cli'], '8.5.3');
  const android = join(mobile, 'android');
  for (const path of ['gradlew', 'gradlew.bat', 'gradle/wrapper/gradle-wrapper.jar', 'settings.gradle', 'app/src/main/java/com/example/lumicamp/MainActivity.java']) await access(join(android, path));
  const manifest = await readFile(join(android, 'app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  const permissions = [...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(permissions, ['android.permission.INTERNET'], '最小壳不申请无关权限');
  const gradle = await readFile(join(android, 'app/build.gradle'), 'utf8');
  assert(gradle.includes(`applicationId "${config.appId}"`));
  const variables = await readFile(join(android, 'variables.gradle'), 'utf8');
  for (const [key, value] of [['minSdkVersion', 24], ['compileSdkVersion', 36], ['targetSdkVersion', 36]]) assert.match(variables, new RegExp(`${key} = ${value}\\b`));
  return { config, mobile: resolve(mobile), android: resolve(android) };
}
