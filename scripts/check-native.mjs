import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { checkNativeProject, inspectAndroidTools, verifyNativeAssets } from './lib/native-checks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const { config, mobile, android } = await checkNativeProject(root);
  console.log('原生工程检查通过：Capacitor 8.5.3、Android 最小入口、本地资源与限制配置。');
  if (process.argv.includes('--synced')) {
    const copiedConfig = JSON.parse(await readFile(join(android, 'app/src/main/assets/capacitor.config.json'), 'utf8'));
    const { validateNativeConfig } = await import('./lib/native-checks.mjs');
    validateNativeConfig(copiedConfig);
    const count = await verifyNativeAssets(resolve(mobile, config.webDir), join(android, 'app/src/main/assets/public'));
    console.log(`原生资源同步检查通过：${count} 个 Vite 文件 SHA256 一致，无过期额外文件。`);
  }
  if (process.argv.includes('--tools')) {
    const tools = await inspectAndroidTools();
    console.log(JSON.stringify(tools, null, 2));
    console.log(`iOS：${process.platform === 'darwin' ? '需另外核验 Xcode 26+ 与签名环境。' : '当前非 macOS，不能执行 iOS 原生构建与签名。'}`);
    if (!tools.adb) console.log('设备安装验证还需 platform-tools/adb 与已连接真机或模拟器。');
    if (process.platform === 'win32' && /[^\x00-\x7F]/.test(root)) console.log('当前 Windows 项目路径含中文；Android 构建请使用 ASCII 路径检出，避免 AGP 路径检查与本地工具兼容问题。');
    if (!tools.ready) { console.error('Android 工具链未就绪：未执行 Gradle 构建，未生成 APK。'); process.exitCode = 1; }
  }
} catch (error) {
  console.error(`原生检查失败：${error.message}`);
  process.exitCode = 1;
}
