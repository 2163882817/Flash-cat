import { readFile } from 'node:fs/promises';
import type { EmailPurpose } from './auth-types.js';

const imageFiles = [
  { filename: 'hero.jpg', cid: 'hero@lumi.invalid', contentType: 'image/jpeg' },
  { filename: 'logo.png', cid: 'logo@lumi.invalid', contentType: 'image/png' },
  { filename: 'footer.png', cid: 'footer@lumi.invalid', contentType: 'image/png' },
  { filename: 'shield.png', cid: 'shield@lumi.invalid', contentType: 'image/png' },
] as const;

// Read only our bundled assets. Nodemailer keeps file/URL access disabled.
export async function loadVerificationEmailImages() {
  return Promise.all(imageFiles.map(async image => ({
    ...image,
    content: await readFile(new URL(`./email-assets/${image.filename}`, import.meta.url)),
    contentDisposition: 'inline' as const,
  })));
}

export function renderVerificationEmail(code: string, purpose: EmailPurpose) {
  if (typeof code !== 'string' || code.length !== 6 || !/^[0-9]{6}$/.test(code) || !['REGISTER', 'LOGIN', 'DELETE', 'RESTORE'].includes(purpose)) {
    throw new Error('验证码邮件参数无效');
  }
  const verb = {REGISTER:'注册',LOGIN:'登录',DELETE:'申请注销',RESTORE:'撤回注销申请'}[purpose];
  const action = {REGISTER:'注册噜咪营地',LOGIN:'登录噜咪营地',DELETE:'申请注销噜咪营地账号',RESTORE:'撤回噜咪营地账号的注销申请'}[purpose];
  const subject = `噜咪营地${verb}验证码`;
  const text = `亲爱的冒险家：\n你正在${action}，你的${verb}验证码是：${code}\n验证码 5 分钟内有效，仅可使用一次。\n请勿向他人透露验证码，营地工作人员也不会向你索取。\n如果这不是你的操作，请忽略此邮件。\n\n和噜咪一起，把冒险聊成日常。\n此邮件由系统自动发送，请勿直接回复。`;
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${subject}</title>
<style>
@media screen and (min-width:481px){.mail-code{font-size:96px!important;letter-spacing:4px!important}}
@media screen and (max-width:480px){.mail-wrap{padding:12px 8px!important}.mail-content{padding:26px 22px 0!important}.mail-title{font-size:26px!important}.mail-code{font-size:48px!important;letter-spacing:3px!important;padding:16px 0!important}.mail-brand{padding:16px 22px!important}.mail-footer{padding:26px 18px 22px!important}.mail-note{font-size:13px!important}}
</style></head>
<body style="margin:0;padding:0;width:100%;background-color:#f2f1f8;color:#59443c;font-family:'Microsoft YaHei','PingFang SC',Arial,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">你的噜咪营地${verb}验证码，5 分钟内有效，请勿向他人透露。</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#f2f1f8;"><tr><td class="mail-wrap" align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;background-color:#fffefc;border:1px solid #e3deea;border-radius:20px;overflow:hidden;">
<tr><td style="padding:12px 12px 0;"><img src="cid:hero@lumi.invalid" width="614" alt="噜咪和冒险伙伴一起出发" style="display:block;width:100%;max-width:614px;height:auto;border:0;border-radius:14px 14px 0 0;"></td></tr>
<tr><td class="mail-brand" style="padding:17px 38px;background-color:#fffdf8;">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="76" style="width:76px;vertical-align:middle;"><img src="cid:logo@lumi.invalid" width="72" alt="闪耀吧！噜咪" style="display:block;width:72px;height:auto;border:0;"></td><td style="padding-left:10px;vertical-align:middle;font-size:22px;font-weight:700;line-height:1.5;color:#59443c;">噜咪营地</td></tr></table>
</td></tr>
<tr><td class="mail-content" style="padding:30px 40px 0;">
<h1 class="mail-title" style="margin:0 0 18px;font-size:34px;font-weight:700;line-height:1.4;color:#715a88;"><span style="display:inline-block;">你的${verb}</span><span style="display:inline-block;">验证码</span></h1>
<p style="margin:0 0 12px;font-size:18px;font-weight:700;line-height:1.7;">亲爱的冒险家：</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.9;color:#706676;"><span style="display:inline-block;">你正在${action}，</span><span style="display:inline-block;">请在验证页面输入以下<span style="white-space:nowrap;">验证码：</span></span></p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td class="mail-code" align="center" dir="ltr" translate="no" style="padding:16px 0 18px;border-top:2px solid #e2d3ed;border-bottom:2px solid #e2d3ed;color:#715a88;font-family:Arial,'Microsoft YaHei',sans-serif;font-size:48px;font-weight:700;line-height:1.25;letter-spacing:3px;white-space:nowrap;user-select:text;"><span style="display:inline-block;padding-right:14px;">${code.slice(0, 3)}</span><span>${code.slice(3)}</span></td></tr></table>
<p style="margin:13px 0 25px;text-align:center;color:#706676;font-size:14px;line-height:1.8;">5 分钟内有效 · 仅可使用一次</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
<tr><td width="40" style="width:40px;padding:0 10px 12px 0;vertical-align:top;"><div style="width:34px;height:34px;border-radius:50%;background-color:#f1ebf7;text-align:center;line-height:34px;"><img src="cid:shield@lumi.invalid" width="19" height="19" alt="" style="display:inline-block;width:19px;height:19px;border:0;vertical-align:middle;"></div></td><td class="mail-note" style="padding:4px 0 12px;font-size:15px;line-height:1.9;color:#706676;">请勿向他人透露验证码，营地工作人员也不会向你索取。</td></tr>
<tr><td width="40" style="width:40px;padding:0 10px 0 0;vertical-align:top;"><div style="width:34px;height:34px;border-radius:50%;background-color:#f1ebf7;text-align:center;line-height:34px;color:#715a88;font-family:Arial,sans-serif;font-size:21px;font-weight:700;">!</div></td><td class="mail-note" style="padding:4px 0 0;font-size:15px;line-height:1.9;color:#706676;"><span style="display:inline-block;">如果这不是你的操作，</span><span style="display:inline-block;">请忽略此邮件。</span></td></tr>
</table></td></tr>
<tr><td class="mail-footer" align="center" background="cid:footer@lumi.invalid" style="padding:52px 20px 22px;background-color:#f3edf8;background-image:url('cid:footer@lumi.invalid');background-repeat:no-repeat;background-position:center bottom;background-size:cover;border-radius:0 0 20px 20px;">
<p style="margin:0 0 5px;font-size:15px;font-weight:700;line-height:1.8;color:#715a88;"><span style="display:inline-block;">和噜咪一起，</span><span style="display:inline-block;">把冒险聊成日常。</span></p>
<p style="margin:0;font-size:12px;line-height:1.8;color:#706676;">此邮件由系统自动发送，<span style="white-space:nowrap;">请勿直接回复。</span></p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { subject, text, html };
}
