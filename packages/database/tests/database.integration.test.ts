import { readFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';

// 覆盖 S0-6-2 首轮五张身份与资料表（docs/03 §6.1）。
const baselineTables = ['game_profiles', 'login_identities', 'profiles', 'sessions', 'users'];
const requiredTables = [...baselineTables, 'consent_records', 'boards', 'roles', 'user_roles', 'follows', 'blocks', 'session_refresh_tokens', 'auth_email_challenges', 'auth_rate_events', 'profile_publications', 'profile_revisions', 'admin_accounts','admin_sessions','admin_auth_rate_events','admin_audit_events'];
const url = process.env.DATABASE_URL;

// 结构化最小接口：类型检查不依赖生成产物，fresh clone 未执行 generate 时仍可 typecheck 与跳过运行。
interface MinimalClient {
  $queryRawUnsafe<T>(query: string): Promise<T>;
  $disconnect(): Promise<void>;
}

describe('迁移基线文件（无需数据库）', () => {
  it('0_init 迁移包含全部五张身份与资料表及 UUID 默认值', async () => {
    const sql = await readFile(new URL('../prisma/migrations/0_init/migration.sql', import.meta.url), 'utf8');
    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS "public"');
    for (const table of baselineTables) expect(sql).toContain(`CREATE TABLE "${table}"`);
    expect(sql).toContain('"id" UUID NOT NULL DEFAULT gen_random_uuid()');
    expect(sql).toContain('CREATE UNIQUE INDEX "login_identities_provider_identifier_hmac_key"');
  });
});

describe.skipIf(!url)('真实数据库集成（需已执行迁移的 PostgreSQL）', () => {
  let prisma: MinimalClient | undefined;

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('连接后基线迁移建立全部身份与资料表', async () => {
    // 生成产物按需动态加载；未运行 `pnpm --filter @lumi/database generate` 时此处给出明确错误。
    const clientSpecifier = '../src/generated/prisma/client.ts';
    const generated = (await import(clientSpecifier)) as {
      PrismaClient: new (options: { adapter: unknown }) => MinimalClient;
    };
    const { PrismaPg } = await import('@prisma/adapter-pg');
    prisma = new generated.PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

    const rows = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name NOT LIKE '\\_%'",
    );
    const names = rows.map(row => row.table_name);
    for (const table of requiredTables) expect(names).toContain(table);
    const guards = await prisma.$queryRawUnsafe<{ tgname: string }[]>(
      "SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('sessions_guard_write','users_revoke_unavailable_sessions','refresh_tokens_guard_write','sessions_seed_refresh_token','login_identities_phone_guard')",
    );
    expect(guards.map(guard => guard.tgname).sort()).toEqual(['login_identities_phone_guard', 'refresh_tokens_guard_write', 'sessions_guard_write', 'sessions_seed_refresh_token', 'users_revoke_unavailable_sessions']);
    const defaults = await prisma.$queryRawUnsafe<{ column_default: string | null }[]>(
      "SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='sessions' AND column_name='family_id'",
    );
    expect(defaults[0]?.column_default).toContain('gen_random_uuid');
  });

  it('users.id 为 UUID 且默认由数据库生成', async () => {
    const columns = await prisma!.$queryRawUnsafe<{ column_name: string; data_type: string; column_default: string | null }[]>(
      "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users'",
    );
    const id = columns.find(column => column.column_name === 'id');
    expect(id?.data_type).toBe('uuid');
    expect(id?.column_default).toContain('gen_random_uuid');
  });
});
