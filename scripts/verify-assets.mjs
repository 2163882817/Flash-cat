import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Exported so failure cases can be checked against temporary fixtures without
// modifying the project's original images or provenance record.
export async function verifyAssets(manifest, projectRoot) {
  if (!manifest || !manifest['官网HTML'] || !Array.isArray(manifest['素材']) || manifest['素材'].length === 0) {
    throw new Error('素材来源清单缺少官网记录或素材列表');
  }

  const entries = [
    { path: manifest['官网HTML']['路径'], hash: manifest['官网HTML']['SHA256'] },
    ...manifest['素材'].flatMap(asset => [
      { path: asset?.['原图路径'], hash: asset?.['原图SHA256'] },
      { path: asset?.['输出路径'], hash: asset?.['输出SHA256'] },
    ]),
  ];
  const checked = new Set();
  const canonicalRoot = await realpath(projectRoot);

  for (const entry of entries) {
    if (typeof entry.path !== 'string' || !entry.path || typeof entry.hash !== 'string' || !/^[a-f\d]{64}$/i.test(entry.hash)) {
      throw new Error('素材来源清单存在无效路径或 SHA256');
    }
    const target = resolve(canonicalRoot, entry.path);
    const withinRoot = path => {
      const location = relative(canonicalRoot, path);
      return location !== '' && location !== '..' && !location.startsWith('../') && !location.startsWith('..\\') && !isAbsolute(location);
    };
    if (isAbsolute(entry.path) || !withinRoot(target)) {
      throw new Error(`素材路径必须位于项目目录内：${entry.path}`);
    }
    if (checked.has(target)) throw new Error(`素材路径重复：${entry.path}`);
    checked.add(target);

    let content;
    try {
      if (!withinRoot(await realpath(target))) throw new Error('符号链接指向项目目录外');
      content = await readFile(target);
    } catch (error) {
      throw new Error(`无法读取素材 ${entry.path}：${error.message}`);
    }
    const actualHash = createHash('sha256').update(content).digest('hex');
    if (actualHash !== entry.hash.toLowerCase()) {
      throw new Error(`素材校验失败：${entry.path}（SHA256 与来源清单不符）`);
    }
  }
  return checked.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const manifest = JSON.parse(await readFile(resolve(root, 'docs/素材来源.json'), 'utf8'));
    const count = await verifyAssets(manifest, root);
    console.log(`素材完整性检查通过：${count} 个原始及页面文件的 SHA256 均与来源清单一致。`);
  } catch (error) {
    console.error(`素材完整性检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
