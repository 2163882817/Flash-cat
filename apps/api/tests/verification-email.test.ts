import { beforeEach, expect, it, vi } from 'vitest';
import { loadVerificationEmailImages, renderVerificationEmail } from '../src/identity/verification-email.js';
import { createSmtpSender } from '../src/identity/email-config.js';

const { sendMail, createTransport, verify, close } = vi.hoisted(() => {
  const sendMail = vi.fn(), verify = vi.fn(), close = vi.fn();
  return { sendMail, verify, close, createTransport: vi.fn(() => ({ sendMail, verify, close })) };
});
vi.mock('nodemailer', () => ({ default: { createTransport } }));
beforeEach(() => { vi.clearAllMocks(); sendMail.mockResolvedValue({ accepted: ['reader@example.com'], rejected: [] }); });

it.each(['LOGIN', 'REGISTER'] as const)('为 %s 生成相应用途，保留真实可复制验证码和纯文本版本', purpose => {
  const verb = purpose === 'LOGIN' ? '登录' : '注册';
  const message = renderVerificationEmail('012345', purpose);
  expect(message.subject).toBe(`噜咪营地${verb}验证码`);
  expect(message.text).toContain('012345');
  const visibleText = message.html.replace(/<[^>]*>/g, '');
  expect(visibleText).toContain('012345');
  expect(visibleText).toContain(`你的${verb}验证码`);
  expect(visibleText).toContain('5 分钟内有效');
  expect(message.html).not.toMatch(/<(script|input|iframe)\b|https?:\/\//i);
  expect(message.html).not.toContain('reader@example.com');
});

it.each([['DELETE','申请注销'],['RESTORE','撤回注销申请']] as const)('为 %s 生成对应用途的验证码邮件', (purpose,verb) => {
  const message = renderVerificationEmail('012345', purpose);
  expect(message.subject).toBe(`噜咪营地${verb}验证码`);
  expect(message.text).toContain('012345');
  const visibleText = message.html.replace(/<[^>]*>/g, '');
  expect(visibleText).toContain('012345');
  expect(visibleText).toContain(`你的${verb}验证码`);
  expect(visibleText).toContain('5 分钟内有效');
  expect(message.html).not.toMatch(/<(script|input|iframe)\b|https?:\/\//i);
});

it('模板拒绝非六位数字或未知用途，避免意外 HTML 插入', () => {
  for (const code of ['12345', '1234567', '１２３４５６', '<img/>', '12345\n', '123456\n']) {
    expect(() => renderVerificationEmail(code, 'LOGIN')).toThrow('验证码邮件参数无效');
  }
  expect(() => renderVerificationEmail('123456', 'unknown' as 'LOGIN')).toThrow();
});

it('所有 CID 均由真实图片 Buffer 提供，邮件不需要访问外部素材地址', async () => {
  const images = await loadVerificationEmailImages();
  const html = renderVerificationEmail('012345', 'LOGIN').html;
  const references = new Set([...html.matchAll(/cid:([\w.@-]+)/g)].map(match => match[1]));
  expect(references).toEqual(new Set(images.map(image => image.cid)));
  expect(images.reduce((size, image) => size + image.content.length, 0)).toBeLessThan(400_000);
  for (const image of images) {
    expect(Buffer.isBuffer(image.content)).toBe(true);
    expect(image.content.length).toBeGreaterThan(100);
    expect(image.contentDisposition).toBe('inline');
    expect('path' in image).toBe(false);
    expect(image.content.subarray(0, image.contentType === 'image/png' ? 4 : 2)).toEqual(
      image.contentType === 'image/png' ? Buffer.from([137, 80, 78, 71]) : Buffer.from([255, 216]),
    );
  }
});

it('SMTP 发件接入 HTML、纯文本和 CID 图片，并保留文件/URL访问限制', async () => {
  const sender = await createSmtpSender({ SMTP_HOST: 'smtp.example.com', SMTP_USER: 'sender@example.com', SMTP_PASSWORD: 'test-only' });
  try {
    await sender.verify();
    expect(verify).toHaveBeenCalledOnce();
    await sender.send({ email: 'reader@example.com', code: '012345', purpose: 'REGISTER', challengeId: 'test-only', expiresAt: new Date().toISOString() });
    expect(sendMail).toHaveBeenCalledOnce();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: { name: '噜咪营地', address: 'sender@example.com' },
      to: 'reader@example.com', subject: '噜咪营地注册验证码',
      html: expect.stringContaining('你的注册'), text: expect.stringContaining('012345'),
      attachments: expect.arrayContaining([expect.objectContaining({ cid: 'hero@lumi.invalid', content: expect.any(Buffer) })]),
      disableFileAccess: true, disableUrlAccess: true,
    }));
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ secure: true, requireTLS: true }));
  } finally { await sender.close?.(); }
  expect(close).toHaveBeenCalledOnce();
});

it('邮件服务器拒收或抛错时仍返回失败，不把生成模板当成发送成功', async () => {
  const sender = await createSmtpSender({ SMTP_HOST: 'smtp.example.com', SMTP_USER: 'sender@example.com', SMTP_PASSWORD: 'test-only' });
  const delivery = { email: 'reader@example.com', code: '012345', purpose: 'LOGIN' as const, challengeId: 'test-only', expiresAt: new Date().toISOString() };
  try {
    sendMail.mockResolvedValueOnce({ accepted: [], rejected: ['reader@example.com'] });
    await expect(sender.send(delivery)).rejects.toThrow('邮件投递未完成');
    sendMail.mockRejectedValueOnce(new Error('test-only rejection'));
    await expect(sender.send(delivery)).rejects.toThrow('test-only rejection');
  } finally { await sender.close?.(); }
});
