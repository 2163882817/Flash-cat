import {defineConfig} from 'vitest/config';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
const base=process.env.ADMIN_BASE_PATH?.trim()||'/';
const headers={'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'none'"};
export default defineConfig({base,plugins:[react()],publicDir:fileURLToPath(new URL('../../public',import.meta.url)),server:{host:'127.0.0.1',port:5174,strictPort:true,headers,fs:{deny:['**/.env','**/.env.*','**/.admin.env','**/.local/**','**/*.{crt,pem,key,p12,pfx,jks,keystore}','**/.git/**']},proxy:{'/api/admin/v1':{target:'http://127.0.0.1:4003'}}},preview:{host:'127.0.0.1',port:4174,strictPort:true,headers,proxy:{'/api/admin/v1':{target:'http://127.0.0.1:4003'}}},build:{outDir:'dist',emptyOutDir:true,target:'es2022'},test:{environment:'node',include:['src/**/*.test.ts']}});
