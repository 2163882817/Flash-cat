import {Body, Controller, Get, HttpCode, HttpException, Inject, Module, Param, Post, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {
  decodeAdminUserPage,
  decodeAdminUserStatus,
  decodeAdminUserSummary,
  decodeApplyUserSanctionInput,
  decodeLiftUserSanctionInput,
  decodeObjectId,
} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailProtector} from '../identity/email-protection.js';
import {adminLoginName, audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail = (status: number, message = '用户管理操作未完成'): never => {
  throw new HttpException(message, status);
};

export function maskEmailAddress(raw: string): string {
  const at = raw.indexOf('@');
  if (at <= 0 || at === raw.length - 1) return '***';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

type SanctionJson = {
  id: string;
  kind: string;
  permanent: boolean;
  active: boolean;
  expiresAt: string | null;
  reason: string;
  createdAt: string;
  liftedAt: string | null;
  liftReason: string | null;
};

type UserRow = {
  id: string;
  nickname: string;
  status: string;
  created_at: Date;
  encrypted_identifier: string | null;
  identifier_hmac: string | null;
  sanctions: SanctionJson[];
};

const userSelect = `SELECT u.id, p.nickname, u.status, u.created_at,
  li.encrypted_identifier, li.identifier_hmac,
  COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', s.id,
    'kind', s.kind,
    'permanent', s.permanent,
    'active', (s.lifted_at IS NULL AND (s.permanent OR s.expires_at > clock_timestamp())),
    'expiresAt', s.expires_at,
    'reason', s.reason,
    'createdAt', s.created_at,
    'liftedAt', s.lifted_at,
    'liftReason', s.lift_reason
  )) FROM (SELECT * FROM user_sanctions WHERE user_id=u.id ORDER BY created_at DESC, id DESC LIMIT 20) s), '[]'::jsonb) AS sanctions
  FROM users u
  JOIN profiles p ON p.user_id=u.id
  LEFT JOIN LATERAL (
    SELECT encrypted_identifier, identifier_hmac
    FROM login_identities
    WHERE user_id=u.id AND provider='email'
    ORDER BY created_at DESC LIMIT 1
  ) li ON true`;

export class AdminUserService {
  readonly #key: Buffer;

  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: AdminAuthService,
    key: Uint8Array,
    private readonly namespace: string,
    private readonly emailProtector?: EmailProtector,
  ) {
    if (key.byteLength !== 32) throw Error('用户管理游标配置无效');
    this.#key = Buffer.from(key);
  }

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  #sign(login: string, q: string, status: string, id: string) {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify(['admin-users-v1', this.namespace, login, q, status, id]))
      .digest('hex');
  }

  #mask(row: UserRow): string | null {
    if (!row.encrypted_identifier || !row.identifier_hmac) return null;
    if (!this.emailProtector) return '已绑定邮箱（已掩码）';
    const opened = this.emailProtector.open({
      userId: row.id,
      encryptedIdentifier: row.encrypted_identifier,
      identifierHmac: row.identifier_hmac,
    });
    if (!opened) return '已绑定邮箱（已掩码）';
    return maskEmailAddress(opened.reveal());
  }

  #dto(row: UserRow) {
    return decodeAdminUserSummary({
      id: row.id,
      nickname: row.nickname,
      status: row.status,
      maskedEmail: this.#mask(row),
      createdAt: new Date(row.created_at).toISOString(),
      sanctions: row.sanctions.map(item => ({
        ...item,
        expiresAt: item.expiresAt ? new Date(item.expiresAt).toISOString() : null,
        createdAt: new Date(item.createdAt).toISOString(),
        liftedAt: item.liftedAt ? new Date(item.liftedAt).toISOString() : null,
      })),
    });
  }

  async #identity(tx: DatabaseSqlClient, adminId: string, login: string) {
    const found = await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1', [adminId]);
    if ((found.rows[0] as {login_name: string} | undefined)?.login_name !== login) return fail(412);
  }

  async list(cookie: string | undefined, expected: unknown, query: Record<string, unknown>) {
    const raw = this.auth.readCookie(cookie);
    await this.auth.requirePermission(raw, 'MANAGE_USERS');
    const login = adminLoginName(expected);
    if (Object.keys(query).some(key => !['q', 'status', 'cursor'].includes(key))) return fail(400);
    const q = typeof query.q === 'string' ? query.q.trim() : '';
    if (query.q !== undefined && (typeof query.q !== 'string' || [...q].length > 40)) return fail(400);
    let status: string | null = null;
    if (query.status !== undefined && query.status !== '') {
      try { status = decodeAdminUserStatus(query.status); } catch { return fail(400); }
    }
    let after: string | null = null;
    if (query.cursor !== undefined) {
      if (typeof query.cursor !== 'string' || query.cursor.length !== 101) return fail(400);
      const [id, sig, ...extra] = query.cursor.split('.');
      try { after = decodeObjectId(id); } catch { return fail(400); }
      if (extra.length || !/^[a-f0-9]{64}$/.test(sig ?? '')
        || !timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(this.#sign(login, q, status ?? '', after), 'hex'))) {
        return fail(400);
      }
    }
    return this.auth.withPermission(raw, 'MANAGE_USERS', [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const rows = await tx.query(
        `${userSelect}
          WHERE ($1::text = '' OR p.nickname ILIKE '%' || $1 || '%')
            AND ($2::text IS NULL OR u.status::text = $2)
            AND ($3::uuid IS NULL OR u.id > $3)
          ORDER BY u.id LIMIT 21`,
        [q, status, after],
      );
      const items = (rows.rows as UserRow[]).slice(0, 20).map(row => this.#dto(row));
      const last = items.at(-1);
      const hasMore = rows.rows.length > 20;
      return decodeAdminUserPage({
        items,
        hasMore,
        nextCursor: hasMore && last ? last.id + '.' + this.#sign(login, q, status ?? '', last.id) : null,
      });
    });
  }

  async applySanction(cookie: string | undefined, expected: unknown, value: unknown, body: unknown, requestId?: string) {
    const raw = this.auth.readCookie(cookie);
    await this.auth.requirePermission(raw, 'MANAGE_USERS', undefined, requestId);
    const login = adminLoginName(expected);
    let targetUserId: string, input: ReturnType<typeof decodeApplyUserSanctionInput>;
    try {
      targetUserId = decodeObjectId(value);
      input = decodeApplyUserSanctionInput(body);
    } catch { return fail(400); }
    return this.auth.withPermission(raw, 'MANAGE_USERS', [targetUserId], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      if (permit.userId === targetUserId) return fail(403, '不能对自己施加处置');
      const targetAdmin = await tx.query('SELECT id FROM admin_accounts WHERE user_id=$1 LIMIT 1', [targetUserId]);
      if (targetAdmin.rows.length) return fail(403, '不能在此处处置管理员账号');
      const userRes = await tx.query('SELECT id, status FROM users WHERE id=$1', [targetUserId]);
      const user = userRes.rows[0] as {id: string; status: string} | undefined;
      if (!user) return fail(404);
      if (user.status === 'DELETED') return fail(409, '已注销账号无法施加处置');

      const existing = await tx.query(
        `SELECT id FROM user_sanctions
          WHERE user_id=$1 AND kind=$2 AND lifted_at IS NULL AND (permanent OR expires_at > clock_timestamp())
          LIMIT 1`,
        [targetUserId, input.kind],
      );
      if (existing.rows.length) return fail(409, '该用户已有同类生效中的处置');

      if (input.permanent) {
        await tx.query(
          `INSERT INTO user_sanctions(user_id,kind,permanent,expires_at,reason,created_by_admin_id,request_id)
            VALUES($1,$2,true,NULL,$3,$4,$5)`,
          [targetUserId, input.kind, input.reason, permit.adminId, requestId ?? null],
        );
      } else {
        await tx.query(
          `INSERT INTO user_sanctions(user_id,kind,permanent,expires_at,reason,created_by_admin_id,request_id)
            SELECT $1,$2,false,clock_timestamp() + ($3::int * interval '1 hour'),$4,$5,$6`,
          [targetUserId, input.kind, input.durationHours, input.reason, permit.adminId, requestId ?? null],
        );
      }

      if (input.kind === 'ACCOUNT_RESTRICT' && user.status === 'ACTIVE') {
        await tx.query(
          "UPDATE users SET status='RESTRICTED',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",
          [targetUserId],
        );
        await tx.query(
          'UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL',
          [targetUserId],
        );
      }

      await audit(
        tx,
        permit.adminId,
        permit.userId,
        'USER_SANCTION_APPLIED',
        'SUCCESS',
        `对用户 ${targetUserId} 施加 ${input.kind}${input.permanent ? '（永久）' : `（${input.durationHours}小时）`}：${input.reason.slice(0, 120)}`,
        requestId,
      );
      const updated = await tx.query(`${userSelect} WHERE u.id=$1`, [targetUserId]);
      return this.#dto(updated.rows[0] as UserRow);
    }, requestId);
  }

  async liftSanction(
    cookie: string | undefined,
    expected: unknown,
    rawUserId: unknown,
    rawSanctionId: unknown,
    body: unknown,
    requestId?: string,
  ) {
    const raw = this.auth.readCookie(cookie);
    const login = adminLoginName(expected);
    let targetUserId: string, sanctionId: string, input: ReturnType<typeof decodeLiftUserSanctionInput>;
    try {
      targetUserId = decodeObjectId(rawUserId);
      sanctionId = decodeObjectId(rawSanctionId);
      input = decodeLiftUserSanctionInput(body);
    } catch { return fail(400); }

    const preview = await this.db.query(
      'SELECT permanent FROM user_sanctions WHERE id=$1 AND user_id=$2',
      [sanctionId, targetUserId],
    );
    const isPermanent = Boolean((preview.rows[0] as {permanent: boolean} | undefined)?.permanent);
    const permission = isPermanent ? 'LIFT_PERMANENT_SANCTION' : 'MANAGE_USERS';
    await this.auth.requirePermission(raw, permission, undefined, requestId);

    return this.auth.withPermission(raw, permission, [targetUserId], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const found = await tx.query(
        'SELECT id, kind, permanent, lifted_at FROM user_sanctions WHERE id=$1 AND user_id=$2 FOR UPDATE',
        [sanctionId, targetUserId],
      );
      const sanction = found.rows[0] as {id: string; kind: string; permanent: boolean; lifted_at: Date | null} | undefined;
      if (!sanction) return fail(404);
      if (sanction.lifted_at) return fail(409, '该处置已解除');

      await tx.query(
        'UPDATE user_sanctions SET lifted_at=clock_timestamp(),lifted_by_admin_id=$2,lift_reason=$3 WHERE id=$1',
        [sanctionId, permit.adminId, input.reason],
      );

      if (sanction.kind === 'ACCOUNT_RESTRICT') {
        const remaining = await tx.query(
          `SELECT id FROM user_sanctions
            WHERE user_id=$1 AND kind='ACCOUNT_RESTRICT' AND lifted_at IS NULL AND (permanent OR expires_at > clock_timestamp())
            LIMIT 1`,
          [targetUserId],
        );
        if (!remaining.rows.length) {
          await tx.query(
            "UPDATE users SET status='ACTIVE',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 AND status='RESTRICTED'",
            [targetUserId],
          );
        }
      }

      await audit(
        tx,
        permit.adminId,
        permit.userId,
        'USER_SANCTION_LIFTED',
        'SUCCESS',
        `解除用户 ${targetUserId} 处置 ${sanction.kind}（${sanctionId}）：${input.reason.slice(0, 120)}`,
        requestId,
      );
      const updated = await tx.query(`${userSelect} WHERE u.id=$1`, [targetUserId]);
      return this.#dto(updated.rows[0] as UserRow);
    }, requestId);
  }
}

@Controller('users')
class AdminUsersController {
  constructor(@Inject(AdminUserService) private readonly service: AdminUserService) {}

  @Get()
  list(@Req() request: FastifyRequest, @Query() query: Record<string, unknown>) {
    return this.service.list(request.headers.cookie, request.headers['x-expected-admin'], query);
  }

  @Post(':id/sanctions')
  @HttpCode(200)
  apply(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
    return this.service.applySanction(request.headers.cookie, request.headers['x-expected-admin'], id, body, request.id);
  }

  @Post(':id/sanctions/:sanctionId/lift')
  @HttpCode(200)
  lift(
    @Req() request: FastifyRequest,
    @Param('id') id: string,
    @Param('sanctionId') sanctionId: string,
    @Body() body: unknown,
  ) {
    this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
    return this.service.liftSanction(
      request.headers.cookie,
      request.headers['x-expected-admin'],
      id,
      sanctionId,
      body,
      request.id,
    );
  }
}

@Module({})
export class AdminUsersModule {
  static configure(service?: AdminUserService): DynamicModule {
    return service
      ? {
          module: AdminUsersModule,
          controllers: [AdminUsersController],
          providers: [{provide: AdminUserService, useValue: service}],
        }
      : {module: AdminUsersModule};
  }
}
