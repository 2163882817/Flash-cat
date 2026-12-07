import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthDatabase } from '../src/identity/auth-database.js';
import { finalizeDueAccountDeletions } from '../src/privacy/account-erasure.js';

const script = fileURLToPath(new URL('../../../scripts/replay-deletion-ledger.mjs', import.meta.url));
const apiRoot = fileURLToPath(new URL('../', import.meta.url));
const cleanupDirs: string[] = [];

function runCli(args: string[], extra: NodeJS.ProcessEnv = {}) {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    NODE_ENV: 'test',
    ...extra,
  };
  return spawnSync(process.execPath, [script, ...args], {
    env,
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
}

afterAll(async () => {
  for (const dir of cleanupDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('删除清单重放运维命令与容灾演练', () => {
  it('拒绝缺少参数、无效参数、未配置数据库及越界 PGlite 路径', () => {
    for (const args of [[], ['--unknown'], ['--dry-run', 'extra']]) {
      const result = runCli(args, { AUTH_DATABASE_DRIVER: 'pglite', AUTH_DATA_DIR: '.local/never' });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
    }
    const noDriver = runCli(['--dry-run'], {});
    expect(noDriver.status).toBe(1);

    const escapePath = runCli(['--dry-run'], {
      AUTH_DATABASE_DRIVER: 'pglite',
      AUTH_DATA_DIR: '../../outside-local',
    });
    expect(escapePath.status).toBe(1);
  });

  it('演练 --dry-run 与 --execute 在备份恢复场景下幂等重放删除清单', async () => {
    const localRoot = path.join(apiRoot, '.local');
    await mkdir(localRoot, { recursive: true });
    const dataRel = `.local/test-replay-drill-${randomUUID()}`;
    const dataAbs = path.join(apiRoot, dataRel);
    cleanupDirs.push(dataAbs);

    const userId = randomUUID();
    const requestId = randomUUID();
    const db = await createAuthDatabase({
      driver: 'pglite',
      environment: 'development',
      dataDir: dataAbs,
    });
    try {
      await db.query('INSERT INTO users(id) VALUES($1)', [userId]);
      await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [userId, '演练待注销账号']);
      const now = Date.now();
      const reqAt = new Date(now - 9 * 24 * 3600 * 1000).toISOString();
      const withdrawUntil = new Date(now - 2 * 24 * 3600 * 1000).toISOString();
      await db.query(
        `INSERT INTO account_deletion_requests(id,user_id,requested_at,withdraw_until,status)
         VALUES($1,$2,$3,$4,'PENDING')`,
        [requestId, userId, reqAt, withdrawUntil],
      );
      await finalizeDueAccountDeletions(db);

      // Simulate restoring a stale backup where user status reverted while deletion ledger remains.
      await db.query("UPDATE users SET status='ACTIVE',deleted_at=NULL WHERE id=$1", [userId]);
      await db.query("UPDATE profiles SET nickname='恢复前的旧昵称' WHERE user_id=$1", [userId]);
    } finally {
      await db.close();
    }

    const dryRun = runCli(['--dry-run'], {
      AUTH_DATABASE_DRIVER: 'pglite',
      AUTH_DATA_DIR: dataRel,
    });
    expect(dryRun.status, dryRun.stderr).toBe(0);
    const dryJson = JSON.parse(dryRun.stdout.trim());
    expect(dryJson).toMatchObject({
      mode: 'dry-run',
      ledgerEntries: 1,
      pendingReplayUsers: 1,
    });

    const execRun = runCli(['--execute'], {
      AUTH_DATABASE_DRIVER: 'pglite',
      AUTH_DATA_DIR: dataRel,
    });
    expect(execRun.status, execRun.stderr).toBe(0);
    const lines = execRun.stdout
      .trim()
      .split(/\r?\n/)
      .map(line => JSON.parse(line));
    const backupLine = lines.find(item => item.phase === 'BACKUP_COMPLETE');
    const execLine = lines.find(item => item.mode === 'execute');
    expect(backupLine?.backup).toBeTruthy();
    if (backupLine?.backup) cleanupDirs.push(backupLine.backup);
    expect(execLine).toEqual({ mode: 'execute', replayed: 1 });

    const verifyDb = await createAuthDatabase({
      driver: 'pglite',
      environment: 'development',
      dataDir: dataAbs,
    });
    try {
      const user = await verifyDb.query('SELECT status,deleted_at FROM users WHERE id=$1', [userId]);
      expect(user.rows[0]).toMatchObject({ status: 'DELETED' });
      expect((user.rows[0] as { deleted_at: Date | null }).deleted_at).not.toBeNull();
      const profile = await verifyDb.query('SELECT nickname FROM profiles WHERE user_id=$1', [userId]);
      expect(profile.rows[0]).toEqual({ nickname: '已注销用户' });
    } finally {
      await verifyDb.close();
    }
  }, 60000);
});
