import { cp, mkdir, realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const apiDir = fileURLToPath(new URL('../apps/api/', import.meta.url));
let db;

try {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['--dry-run', '--execute'].includes(mode)) {
    throw Error('ARGS');
  }
  if (process.env.NODE_ENV !== 'test') {
    try {
      process.loadEnvFile(path.join(apiDir, '.env'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const environment = process.env.NODE_ENV ?? 'development';
  const driver = process.env.AUTH_DATABASE_DRIVER;
  if (!['pglite', 'postgres'].includes(driver)) {
    throw Error('DATABASE_NOT_CONFIGURED');
  }
  if (driver === 'postgres' && !process.env.DATABASE_URL) {
    throw Error('DATABASE_URL_MISSING');
  }

  let dataDir;
  let localRoot;
  if (driver === 'pglite') {
    if (!process.env.AUTH_DATA_DIR) throw Error('DATABASE_NOT_CONFIGURED');
    localRoot = await realpath(path.join(apiDir, '.local'));
    const candidate = path.resolve(apiDir, process.env.AUTH_DATA_DIR);
    await mkdir(candidate, { recursive: true });
    dataDir = await realpath(candidate);
    const relative = path.relative(localRoot, dataDir);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw Error('DATABASE_PATH_INVALID');
    }
  }

  const { createAuthDatabase } = await import('../apps/api/dist/identity/auth-database.js');
  const { replayDeletionLedger } = await import('../apps/api/dist/privacy/account-erasure.js');

  db = await createAuthDatabase({
    driver,
    environment,
    dataDir,
    url: process.env.DATABASE_URL,
    beforeLocalOpen:
      driver === 'pglite' && mode === '--execute'
        ? async source => {
            const backup = path.join(localRoot, 'backups', 'erasure-replay-' + randomUUID());
            await mkdir(path.dirname(backup), { recursive: true });
            await cp(source, backup, { recursive: true, errorOnExist: true, force: false });
            console.log(JSON.stringify({ phase: 'BACKUP_COMPLETE', backup }));
          }
        : undefined,
  });

  if (mode === '--dry-run') {
    const ledger = await db.query(
      'SELECT count(*)::int AS total, max(replayed_at) AS last_replayed_at FROM account_deletion_ledger',
      [],
    );
    const pending = await db.query(
      `SELECT count(*)::int AS count FROM account_deletion_ledger l
       JOIN users u ON u.id=l.user_id
       WHERE u.status<>'DELETED' OR u.deleted_at IS NULL`,
      [],
    );
    const row = ledger.rows[0];
    console.log(
      JSON.stringify({
        mode: 'dry-run',
        ledgerEntries: row.total,
        pendingReplayUsers: pending.rows[0].count,
        lastReplayedAt: row.last_replayed_at ? new Date(row.last_replayed_at).toISOString() : null,
      }),
    );
  } else {
    const result = await replayDeletionLedger(db);
    console.log(JSON.stringify({ mode: 'execute', ...result }));
  }
} catch {
  console.error(
    '删除清单重放未完成：请传入 --dry-run 或 --execute，并确认已构建 @lumi/api、数据库配置正确且本地 PGlite 已停止 API 进程以释放锁。',
  );
  process.exitCode = 1;
} finally {
  await db?.close();
}
