import { createRequire } from 'node:module';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';

// Optional design-time tool. Pass a Sharp module directory if not installed here.
// Committed generated assets are copied by the API build without using Sharp.
const require = createRequire(import.meta.url);
const sharp = require(process.argv[2] || 'sharp');
const destination = new URL('../../apps/api/src/identity/email-assets/', import.meta.url);
await mkdir(destination, { recursive: true });
await sharp(fileURLToPath(new URL('../../public/assets/lumi/hero.png', import.meta.url)))
  .resize(1280, 512, { fit: 'cover', position: 'centre' }).jpeg({ quality: 85, mozjpeg: true })
  .toFile(fileURLToPath(new URL('hero.jpg', destination)));
await copyFile(new URL('../../public/assets/lumi/logo.png', import.meta.url), new URL('logo.png', destination));
await sharp(await readFile(new URL('./footer-source.svg', import.meta.url))).png()
  .toFile(fileURLToPath(new URL('footer.png', destination)));
const shield = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24"><path fill="none" stroke="#715a88" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3l8 3v6c0 4-5 8-8 9-3-1-8-5-8-9V6zM8.5 11.5l2.5 2.5 4.5-5"/></svg>';
await sharp(Buffer.from(shield)).png().toFile(fileURLToPath(new URL('shield.png', destination)));
const files = [
  ['原始官网主视觉', new URL('../../public/assets/lumi/hero.png', import.meta.url)],
  ['原始官网标识', new URL('../../public/assets/lumi/logo.png', import.meta.url)],
  ['邮件主视觉', new URL('hero.jpg', destination)],
  ['邮件标识', new URL('logo.png', destination)],
  ['底纹矢量源文件', new URL('./footer-source.svg', import.meta.url)],
  ['邮件底纹', new URL('footer.png', destination)],
  ['安全提示图标', new URL('shield.png', destination)],
];
const manifest = [];
for (const [role, url] of files) {
  const data = await readFile(url);
  manifest.push({ role, file: relative(fileURLToPath(new URL('../../', import.meta.url)), fileURLToPath(url)).replaceAll('\\', '/'), bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
}
await writeFile(new URL('./email-assets-manifest.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');
console.log('邮件素材已准备：原画仅裁切压缩，Logo 原文件复制，底纹从本地矢量导出。');
