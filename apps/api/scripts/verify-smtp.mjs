import {createSmtpSender} from '../dist/identity/email-config.js';
try{process.loadEnvFile(new URL('../.env',import.meta.url));}catch{console.error('本地邮件配置读取失败');process.exit(1);}
let sender;
try{sender=await createSmtpSender(process.env);await sender.verify();console.log(JSON.stringify({smtpAuthenticated:true,emailSent:false,credentialsPrinted:false}));}
catch{console.error('SMTP 连接或认证失败，请核对本地配置、网络和邮箱授权状态。');process.exitCode=1;}
finally{await sender?.close();}
