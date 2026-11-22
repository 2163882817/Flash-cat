import {Body, Controller, Get, Header, HttpException, Inject, Module, Param, Post, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {createHash} from 'node:crypto';
import {decodeIdempotencyKey, decodeObjectId, decodeRecruitmentInput, decodeRecruitmentTarget, decodeUtcTimestamp} from '@lumi/contracts';
import type {ManagedRecruitment, PublicRecruitment, PublicRecruitmentPage, RecruitmentDictionary, RecruitmentInput} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {RecruitmentApplicationService} from './applications.js';
import {RecruitmentCollaborationService} from './collaboration.js';
import {recordRecruitmentClosure} from './lifecycle.js';

const fail = (status: number): never => { throw new HttpException('招募请求未完成', status); };
type Row = {
  id: string; title: string; target: PublicRecruitment['target']; platform_id: string;
  public_scope: PublicRecruitment['scope']; server_id: string | null; total_slots: number;
  deadline_at: Date | string; starts_at: Date | string | null; requirements: string;
  platform_name: string; server_name: string | null; nickname: string | null; open: boolean;
  closed_at: Date | null; close_reason: string | null; version: number;
  full: boolean;
};
const approvedCount = `(SELECT count(*) FROM recruitment_applications a WHERE a.recruitment_id=r.id AND a.status='APPROVED')`;
const select = `SELECT r.*,p.name AS platform_name,s.name AS server_name,
  pr.nickname,(r.closed_at IS NULL AND r.expired_at IS NULL AND r.deadline_at>statement_timestamp()) AS open,
  ${approvedCount}>=r.total_slots-1 AS full,
  CASE WHEN r.scope='CROSS_SERVER' AND COALESCE(p.active AND c.verified_at<=statement_timestamp(),false)=false
   THEN 'UNKNOWN' ELSE r.scope END AS public_scope
  FROM recruitments r JOIN users u ON u.id=r.author_id AND u.status='ACTIVE' AND u.deleted_at IS NULL
  JOIN game_platforms p ON p.id=r.platform_id LEFT JOIN game_servers s ON s.id=r.server_id AND s.platform_id=r.platform_id
  LEFT JOIN recruitment_crossplay c ON c.target=r.target AND c.platform_id=r.platform_id
  LEFT JOIN profiles profile ON profile.user_id=r.author_id
  LEFT JOIN profile_publications pr ON pr.id=profile.public_revision_id AND pr.user_id=r.author_id`;

function dto(row: Row): PublicRecruitment {
  return {id: row.id, title: row.title, target: row.target, platformId: row.platform_id, scope: row.public_scope,
    serverId: row.server_id, totalSlots: row.total_slots, deadlineAt: new Date(row.deadline_at).toISOString(),
    startsAt: row.starts_at == null ? null : new Date(row.starts_at).toISOString(), requirements: row.requirements,
    platformName: row.platform_name, serverName: row.server_name, nickname: row.nickname, open: row.open, closed: row.closed_at != null,
    full: row.open && row.full};
}

export class RecruitmentService {
  readonly applications: RecruitmentApplicationService;
  readonly collaboration: RecruitmentCollaborationService;
  constructor(private readonly db: AuthDatabase, private readonly auth: EmailAuthService, grantKey?: Uint8Array) {
    this.applications = new RecruitmentApplicationService(db, auth, grantKey);
    this.collaboration = new RecruitmentCollaborationService(db, auth);
  }

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  async dictionary(): Promise<RecruitmentDictionary> {
    const result = await this.db.query(`SELECT
      ARRAY(SELECT jsonb_build_object('code',code,'label',label) FROM recruitment_targets ORDER BY code) AS targets,
      ARRAY(SELECT jsonb_build_object('id',id,'name',name) FROM game_platforms WHERE active ORDER BY name,id) AS platforms,
      ARRAY(SELECT jsonb_build_object('id',s.id,'platformId',s.platform_id,'name',s.name)
        FROM game_servers s JOIN game_platforms p ON p.id=s.platform_id WHERE s.active AND p.active ORDER BY s.name,s.id) AS servers,
      ARRAY(SELECT jsonb_build_object('target',c.target,'platformId',c.platform_id)
        FROM recruitment_crossplay c JOIN game_platforms p ON p.id=c.platform_id
        WHERE p.active AND c.verified_at<=statement_timestamp() ORDER BY c.target,c.platform_id) AS crossplay`, []);
    return result.rows[0] as RecruitmentDictionary;
  }

  async list(query: Record<string, unknown> = {}): Promise<PublicRecruitmentPage> {
    let target: string | null, platform: string | null, server: string | null, start: string | null, after: string | null;
    try {
      if (Object.keys(query).some(key => !['target', 'platformId', 'serverId', 'startsBefore', 'after'].includes(key))) return fail(400);
      target = query.target === undefined ? null : decodeRecruitmentTarget(query.target);
      platform = query.platformId === undefined ? null : decodeObjectId(query.platformId);
      server = query.serverId === undefined ? null : decodeObjectId(query.serverId);
      start = query.startsBefore === undefined ? null : decodeUtcTimestamp(query.startsBefore);
      after = query.after === undefined ? null : decodeObjectId(query.after);
    } catch { return fail(400); }
    const result = await this.db.query(`${select}
      WHERE r.closed_at IS NULL AND r.expired_at IS NULL AND r.deadline_at>statement_timestamp() AND ${approvedCount}<r.total_slots-1
      AND ($1::text IS NULL OR r.target=$1)
      AND ($2::uuid IS NULL OR r.platform_id=$2) AND ($3::uuid IS NULL OR r.server_id=$3)
      AND ($4::timestamptz IS NULL OR r.starts_at<=$4) AND ($5::uuid IS NULL OR r.id>$5)
      ORDER BY r.id LIMIT 21`, [target, platform, server, start, after]);
    const items = (result.rows as Row[]).slice(0, 20).map(dto);
    return {items, nextCursor: result.rows.length > 20 ? items.at(-1)!.id : null};
  }

  async read(value: unknown, tx: DatabaseSqlClient = this.db) {
    let id: string;
    try { id = decodeObjectId(value); } catch { return fail(404); }
    const result = await tx.query(select + ' WHERE r.id=$1', [id]);
    return result.rows.length ? dto(result.rows[0] as Row) : fail(404);
  }


  private async validateDictionary(tx: DatabaseSqlClient, input: RecruitmentInput) {
    const platform = await tx.query('SELECT id FROM game_platforms WHERE id=$1 AND active FOR SHARE', [input.platformId]);
    if (!platform.rows.length) return fail(422);
    if (input.scope === 'SERVER') {
      const server = await tx.query('SELECT id FROM game_servers WHERE id=$1 AND platform_id=$2 AND active FOR SHARE',
        [input.serverId, input.platformId]);
      if (!server.rows.length) return fail(422);
    }
    if (input.scope === 'CROSS_SERVER') {
      const evidence = await tx.query(`SELECT 1 FROM recruitment_crossplay WHERE target=$1 AND platform_id=$2
        AND verified_at<=statement_timestamp() FOR SHARE`, [input.target, input.platformId]);
      if (!evidence.rows.length) return fail(422);
    }
  }

  private async identity(cookie: string | undefined, expected: unknown) {
    const token = this.auth.readCookie(cookie, 'lumi_session');
    const user = await this.auth.session(token);
    if (!user) return fail(401);
    if (user.id !== expected) return fail(412);
    return {token, owner: user.id};
  }

  private async owned(id: unknown, owner: string, tx: DatabaseSqlClient, lock = false): Promise<ManagedRecruitment> {
    let recruitmentId: string;
    try { recruitmentId = decodeObjectId(id); } catch { return fail(404); }
    const parameters = [recruitmentId, owner];
    if (lock) {
      const locked = await tx.query('SELECT id FROM recruitments WHERE id=$1 AND author_id=$2 FOR UPDATE', parameters);
      if (!locked.rows.length) return fail(404);
    }
    const result = await tx.query(select + ' WHERE r.id=$1 AND r.author_id=$2', parameters);
    const row = result.rows[0] as Row | undefined;
    if (!row) return fail(404);
    return {...dto(row), version: row.version, closeReason: row.close_reason};
  }

  async manage(id: string, cookie: string | undefined, expected: unknown) {
    const {owner} = await this.identity(cookie, expected);
    return this.owned(id, owner, this.db);
  }

  async change(id: string, cookie: string | undefined, expected: unknown, body: unknown, action: 'edit' | 'close') {
    const {owner, token} = await this.identity(cookie, expected);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400);
    const request = body as Record<string, unknown>;
    const {version} = request;
    const field = action === 'edit' ? 'input' : 'reason';
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 ||
      Object.keys(request).length !== 2 || !Object.hasOwn(request, field)) return fail(400);

    let input: RecruitmentInput | undefined;
    let reason: string | undefined;
    if (action === 'edit') {
      try { input = decodeRecruitmentInput(request.input); } catch { return fail(400); }
    } else {
      if (typeof request.reason !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(request.reason)) return fail(400);
      reason = request.reason.trim();
      if (!reason || [...reason].length > 300) return fail(400);
    }

    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const current = await this.auth.session(token, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);
      const recruitment = await this.owned(id, owner, tx, true);
      if (action === 'close' && recruitment.closed && recruitment.version === version + 1 && recruitment.closeReason === reason) return recruitment;
      if (!recruitment.open || recruitment.version !== version) return fail(409);

      if (input) {
        const applications = await tx.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status='APPROVED')::int AS approved FROM recruitment_applications WHERE recruitment_id=$1`, [recruitment.id]);
        const {total,approved} = applications.rows[0] as {total:number;approved:number};
        if (input.totalSlots < approved+1 || (total > 0 && (input.target !== recruitment.target ||
          input.platformId !== recruitment.platformId || input.scope !== recruitment.scope ||
          input.serverId !== recruitment.serverId || input.startsAt !== recruitment.startsAt))) return fail(409);
        await this.validateDictionary(tx, input);
        const updated = await tx.query(`UPDATE recruitments SET title=$2,target=$3,platform_id=$4,scope=$5,
          server_id=$6,total_slots=$7,deadline_at=$8,starts_at=$9,requirements=$10,accepted_count=$11,version=version+1
          WHERE id=$1 AND deadline_at>statement_timestamp()
          AND $8::timestamptz>statement_timestamp() AND $8::timestamptz<=created_at+interval '168 hours' RETURNING id`,
        [recruitment.id, input.title, input.target, input.platformId, input.scope, input.serverId, input.totalSlots,
          input.deadlineAt, input.startsAt, input.requirements,approved]);
        if (!updated.rows.length) return fail(422);
      } else {
        const closed = await tx.query(`UPDATE recruitments SET closed_at=statement_timestamp(),close_reason=$2,
          host_identity_grant=NULL,version=version+1 WHERE id=$1 AND deadline_at>statement_timestamp() RETURNING id`, [recruitment.id, reason]);
        if (!closed.rows.length) return fail(409);
        await tx.query('UPDATE recruitment_applications SET identity_grant=NULL WHERE recruitment_id=$1 AND identity_grant IS NOT NULL',
          [recruitment.id]);
        await recordRecruitmentClosure(tx,recruitment.id,owner,recruitment.version+1);
      }
      return this.owned(id, owner, tx);
    });
  }

  async create(cookie: string | undefined, expected: unknown, body: unknown, key: unknown) {
    let owner: string, input: ReturnType<typeof decodeRecruitmentInput>, operation: string;
    try { owner = decodeObjectId(expected); input = decodeRecruitmentInput(body); operation = decodeIdempotencyKey(key); }
    catch { return fail(400); }
    const token = this.auth.readCookie(cookie, 'lumi_session');
    const user = await this.auth.session(token);
    if (!user) return fail(401);
    if (user.id !== owner) return fail(412);
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const current = await this.auth.session(token, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);

      const previous = await tx.query('SELECT id,request_hash FROM recruitments WHERE author_id=$1 AND idempotency_key=$2', [owner, operation]);
      const prior = previous.rows[0] as {id: string; request_hash: string} | undefined;
      if (prior) return prior.request_hash === hash ? this.read(prior.id, tx) : fail(409);

      await this.validateDictionary(tx, input);

      const result = await tx.query(`INSERT INTO recruitments(author_id,title,target,platform_id,scope,server_id,total_slots,
        deadline_at,starts_at,requirements,idempotency_key,request_hash)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10,$11,$12
        WHERE $8::timestamptz>statement_timestamp() AND $8::timestamptz<=statement_timestamp()+interval '168 hours'
        RETURNING id`, [owner, input.title, input.target, input.platformId, input.scope, input.serverId, input.totalSlots,
        input.deadlineAt, input.startsAt, input.requirements, operation, hash]);
      return result.rows.length ? this.read((result.rows[0] as {id: string}).id, tx) : fail(422);
    });
  }
}

@Controller('recruitments')
class RecruitmentsController {
  constructor(@Inject(RecruitmentService) private readonly service: RecruitmentService) {}

  @Get('dictionary')
  dictionary() { return this.service.dictionary(); }

  @Get()
  list(@Query() query: Record<string, unknown>) { return this.service.list(query); }

  @Get(':id')
  read(@Param('id') id: string) { return this.service.read(id); }

  @Get(':id/manage')
  @Header('Cache-Control', 'private, no-store')
  manage(@Param('id') id: string, @Req() request: FastifyRequest) {
    return this.service.manage(id, request.headers.cookie, request.headers['x-expected-account']);
  }

  @Get(':id/applications')
  @Header('Cache-Control', 'private, no-store')
  listApplications(@Param('id') id: string, @Req() request: FastifyRequest, @Query('after') after: unknown, @Query('state') state: unknown) {
    return this.service.applications.list(id, request.headers.cookie, request.headers['x-expected-account'], after,state);
  }

  @Post(':id/applications')
  @Header('Cache-Control', 'private, no-store')
  changeApplication(@Param('id') id: string, @Req() request: FastifyRequest, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.applications.change(id, headers.cookie, headers['x-expected-account'], body, headers['idempotency-key']);
  }

  @Post(':id/contact')
  @Header('Cache-Control', 'private, no-store')
  changeHostGrant(@Param('id') id:string,@Req() request:FastifyRequest,@Body() body:unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin,headers['x-csrf-token'],headers.cookie);
    return this.service.applications.changeHostGrant(id,headers.cookie,headers['x-expected-account'],body);
  }

  @Get(':id/members')
  @Header('Cache-Control', 'private, no-store')
  members(@Param('id') id:string,@Req() request:FastifyRequest) {
    return this.service.collaboration.members(id,request.headers.cookie,request.headers['x-expected-account']);
  }

  @Get(':id/messages')
  @Header('Cache-Control', 'private, no-store')
  messages(@Param('id') id:string,@Req() request:FastifyRequest,@Query('after') after:unknown) {
    return this.service.collaboration.messages(id,request.headers.cookie,request.headers['x-expected-account'],after);
  }

  @Post(':id/messages')
  @Header('Cache-Control', 'private, no-store')
  postMessage(@Param('id') id:string,@Req() request:FastifyRequest,@Body() body:unknown) {
    const headers=request.headers;
    this.service.guard(headers.origin,headers['x-csrf-token'],headers.cookie);
    return this.service.collaboration.post(id,headers.cookie,headers['x-expected-account'],body,headers['idempotency-key']);
  }

  @Post(':id/edit')
  @Header('Cache-Control', 'private, no-store')
  edit(@Param('id') id: string, @Req() request: FastifyRequest, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.change(id, headers.cookie, headers['x-expected-account'], body, 'edit');
  }

  @Post(':id/close')
  @Header('Cache-Control', 'private, no-store')
  close(@Param('id') id: string, @Req() request: FastifyRequest, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.change(id, headers.cookie, headers['x-expected-account'], body, 'close');
  }

  @Post()
  create(@Req() request: FastifyRequest, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.create(headers.cookie, headers['x-expected-account'], body, headers['idempotency-key']);
  }
}

@Module({})
export class RecruitmentModule {
  static configure(service?: RecruitmentService): DynamicModule {
    return service ? {module: RecruitmentModule, controllers: [RecruitmentsController],
      providers: [{provide: RecruitmentService, useValue: service}]} : {module: RecruitmentModule};
  }
}
