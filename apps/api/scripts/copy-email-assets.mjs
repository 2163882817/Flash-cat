import { copyFile, mkdir } from 'node:fs/promises';

// Keep compiled SMTP sends independent of the source/public folder and cwd.
const source = new URL('../src/identity/email-assets/', import.meta.url);
const destination = new URL('../dist/identity/email-assets/', import.meta.url);
await mkdir(destination, { recursive: true });
for (const filename of ['hero.jpg', 'logo.png', 'footer.png', 'shield.png']) {
  await copyFile(new URL(filename, source), new URL(filename, destination));
}
await mkdir(new URL('../dist/media/',import.meta.url),{recursive:true});
await copyFile(new URL('../src/media/image-worker.mjs',import.meta.url),new URL('../dist/media/image-worker.mjs',import.meta.url));
