import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
console.error(`${pkg.name} 尚未实现（${pkg.lumi.purpose}）。当前可运行客户端请从项目根目录执行 pnpm dev。`);
process.exitCode = 1;
