import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import {lumiWikiSync} from './lumi-wiki-plugin';

export default defineConfig({
  plugins: [react(),lumiWikiSync()],
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  server: { host: '127.0.0.1', port: 5173, strictPort: true, fs:{deny:['**/.env','**/.env.*','**/.admin.env','**/.local/**','**/*.{crt,pem,key,p12,pfx,jks,keystore}','**/.git/**']},proxy:{'/api':{target:'http://127.0.0.1:4002'}} },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy:{'/api':{target:'http://127.0.0.1:4002'}} },
  build: {
    target: 'es2022',
    outDir: fileURLToPath(new URL('../../dist', import.meta.url)),
    emptyOutDir: true,
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
