import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const names = new Set();
let planned = 0;
let implemented = 0;

for (const group of ['apps', 'packages']) {
  const entries = await readdir(new URL(`${group}/`, root), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const path = new URL(`${group}/${entry.name}/package.json`, root);
    const pkg = JSON.parse(await readFile(path, 'utf8'));
    if (pkg.private !== true || !pkg.name?.startsWith('@lumi/') || names.has(pkg.name)) {
      throw new Error(`workspace 包配置无效或名称重复：${fileURLToPath(path)}`);
    }
    names.add(pkg.name);
    const status = pkg.lumi?.status;
    if (!['implemented', 'planned'].includes(status) || !pkg.lumi?.purpose) {
      throw new Error(`workspace 包缺少明确状态和用途：${pkg.name}`);
    }
    if (status === 'planned') planned++;
    else implemented++;
    console.log(`${pkg.name}：${status === 'implemented' ? '已实现' : '规划占位'} — ${pkg.lumi.purpose}`);
  }
}
console.log(`共 ${names.size} 个包：${implemented} 个已实现、${planned} 个规划占位；实际能力以各包说明为准，根检查覆盖共享契约、API 请求基础、数据库入口、NestJS 服务入口、Web SSR 样例和现有客户端。`);
