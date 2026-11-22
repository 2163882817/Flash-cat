// Prisma 7 配置：连接串与迁移路径统一在此管理（schema 不再携带 url）。
// dotenv 仅加载本包目录的 .env（已被 .gitignore 忽略，见 .env.example）。
// 无 DATABASE_URL 时 validate / generate 仍可运行；迁移与内省命令需要连接串。
import path from 'node:path';
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    path: path.join('prisma', 'migrations'),
  },
  datasource: process.env.DATABASE_URL ? { url: process.env.DATABASE_URL } : undefined,
});
