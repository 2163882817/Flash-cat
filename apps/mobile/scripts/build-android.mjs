import { spawn } from 'node:child_process';
import { inspectAndroidTools, verifyNativeAssets } from '../../../scripts/lib/native-checks.mjs';
import { fileURLToPath } from 'node:url';

const tools = await inspectAndroidTools();
if (!tools.ready) { console.error('Android 工具链未就绪，请先运行 pnpm native:doctor。'); process.exit(1); }
const mobile = new URL('../', import.meta.url);
await verifyNativeAssets(fileURLToPath(new URL('../../dist/', mobile)), fileURLToPath(new URL('android/app/src/main/assets/public/', mobile)));
const windows = process.platform === 'win32';
const child = spawn(windows ? (process.env.ComSpec || 'cmd.exe') : './gradlew', windows ? ['/d', '/s', '/c', 'gradlew.bat --no-daemon assembleDebug'] : ['--no-daemon', 'assembleDebug'], {
  cwd: new URL('android/', mobile), windowsHide: true, stdio: 'inherit',
  env: { ...process.env, ANDROID_HOME: tools.sdk, GRADLE_USER_HOME: fileURLToPath(new URL('../../.cache/gradle/', mobile)) },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
