import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadVerificationEmailImages, renderVerificationEmail } from '../dist/identity/verification-email.js';
import nodemailer from 'nodemailer';
import assert from 'node:assert/strict';

// Offline examples only; never access .env, the auth database, or SMTP.
const destination = new URL('../../../artifacts/qa/email-template/', import.meta.url);
await mkdir(destination, { recursive: true });
const images = await loadVerificationEmailImages();
const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
for (const purpose of ['LOGIN', 'REGISTER']) {
  const message = renderVerificationEmail('628319', purpose);
  let html = message.html;
  for (const image of images) {
    html = html.replaceAll(`cid:${image.cid}`, `data:${image.contentType};base64,${image.content.toString('base64')}`);
  }
  const filename = `${purpose.toLowerCase()}.html`;
  await writeFile(new URL(filename, destination), html);
  const { message: mime } = await transport.sendMail({
    from: { name: '噜咪营地', address: 'preview@example.invalid' }, to: 'preview@example.invalid',
    ...message, attachments: images, disableFileAccess: true, disableUrlAccess: true,
  });
  const raw = mime.toString('utf8');
  assert.match(raw, /multipart\/alternative/);
  assert.match(raw, /multipart\/related/);
  assert.match(raw, /Content-Type: text\/plain/);
  assert.match(raw, /Content-Type: text\/html/);
  for (const image of images) assert.ok(raw.includes(`Content-ID: <${image.cid}>`));
  await writeFile(new URL(`${purpose.toLowerCase()}.eml`, destination), mime);
  console.log(resolve(fileURLToPath(new URL(filename, destination))));
}
